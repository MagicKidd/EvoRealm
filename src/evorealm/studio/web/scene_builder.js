import {project,walkable,connected,CASE_HALF} from './collision.js'
const steel='#425569', lamp='#edfff9', enamel='#164b51'
// Instance material codes shared by the shader: 0 plain, 1 earth, 2 granite, 3 steel,
// 4 glass, 5 clay, 6 shadow, 7 brick, 8 armor, 9 silt, 10 wood, 11 fabric,
// 12 emissive, 13 shaft of light, 15 wall, 16 face, 17 skylight, 32+ atlas slot.
const colors=new Map()
function rgb(hex) {
  if(!colors.has(hex)) colors.set(hex,hex===lamp?[1.14,1.18,1.1]:[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255))
  return colors.get(hex)
}
function boxes(out){
  out.round=[]
  out.round.shapes=new Map()
  out.meshes={}
  out.labels=[]
  out.glass=[]
  // A shallow floor decal, shaded separately from the visitor mask.
  out.shadows=[]
  const box=(x,y,z,w,d,h,color,a=0,b=0,material=color===steel?3:0)=>
    out.push(x,y,z,w,d,h,...rgb(color),a,b,material)
  box.round=(x,y,z,w,d,h,color,a=0,b=0,material=color===steel?3:0)=>
    out.round.push(x,y,z,w,d,h,...rgb(color),a,b,material)
  box.mesh=(shape,x,y,z,w,d,h,color,a=0,b=0,material=5)=>{
    const batch=out.meshes[shape]??=[]
    batch.push(x,y,z,w,d,h,...rgb(color),a,b,material)
  }
  // Keep bodies of revolution in the historical round stream, including sculpted profiles.
  box.profile=(shape,...args)=>{
    out.round.shapes.set(out.round.length,shape)
    box.round(...args)
  }
  box.pane=(x,y,z,w,h,a,material=4,tilt=-Math.PI/2)=>
    out.glass.push(x,y,z,w,h,1,.65,.84,.91,a,tilt,material)
  box.sign=(x,y,z,w,label,english,a)=>{
    let index=out.labels.findIndex(([text])=>text===label)
    if(index<0)index=out.labels.push([label,english])-1
    box.mesh('quad',x,y,z,w,w/4,1,'#ffffff',a,-Math.PI/2,32+index)
  }
  box.shadow=(x,y,z,w,d)=>out.shadows.push(x,y,z+.003,w,d,.002,1,1,1,0,0,6)
  return box
}
// Exterior paving and roof signs share the facade plane with the lobby doors.
function plaza(box,[l,n,r,s]){
  const east=l>0,side=east?1:-1,face=east?l:r,edge=east?r:l,mid=(n+s)/2
  const center=(l+r)/2,width=r-l,depth=s-n,stone='#bab7ad',bronze='#977655'
  const x=distance=>face+side*distance
  box(center,mid,-.13,width,depth,.26,stone,0,0,2)
  box(center,mid,.004,width,6,.008,'#d9ceba',0,0,2)
  for(const y of [mid-3,mid+3]){
    box(center,y,.009,width,.18,.012,'#736e63',0,0,2)
    box(center,y+.18,.009,width,.055,.012,bronze,0,0,3)
  }
  for(let u=1.4;u<width;u+=1.4)box(x(u),mid,.011,.016,depth,.006,'#8e8a7e')
  for(const y of [n-.12,s+.12]){
    box(center,y,.36,width,.24,.72,'#9b978e',0,0,2)
    box(center,y,.75,width,.34,.08,stone,0,0,2)
  }
  box(edge+side*.14,mid,.39,.28,depth,.78,'#9b978e',0,0,2)
  box(edge+side*.14,mid,.82,.38,depth,.08,stone,0,0,2)
  // Extend the landscape beyond the walkable parapet, including downward views.
  box(x(width+5),mid,-.52,10,92,.88,'#81b882')
  for(const y of [n-13,s+13])box(center,y,-.52,width,26,.88,'#81b882')
  box(x(width/2+5),mid,-3.12,width+10,92,4.42,'#ac7152')
  box(x(width/2+5),mid,-5.61,width+10,92,.56,'#416c74')
  for(let i=0;i<13;i++)tree(box,x(width+3+i%3),n-4+i*4,i)
  for(let i=0;i<6;i++)for(const y of [n-3,s+3])tree(box,x(2+i*4.6),y,i)
  const span=east?18:16,yaw=-side*Math.PI/2
  box(x(2.25),mid,4.4,4.5,span,.26,'#594f47',0,0,3)
  box(x(4.5),mid,4.45,.18,span,.37,bronze,0,0,3)
  for(let i=0;i<9;i++)box(x(.3+i*.49),mid,4.24,.095,span-.2,.09,'#9d734d',0,0,10)
  for(const v of [-1,1]){
    box(x(2.2),mid+v*(span/2-.28),4.17,4.4,.09,.08,lamp)
    box(x(.08),mid+v*(span/2-.5),2.06,.16,.58,4.12,'#64513f',0,0,3)
  }
  const size=east?7.2:6
  box(x(4.56),mid,4.52,.32,size+.34,size/4+.27,'#294a4b',0,0,3)
  box.sign(x(4.74),mid,4.52,size,east?'秦始皇帝陵博物院 · 一号坑入口':'一号坑西侧出口',
    east?'Pit 1 · Main Entrance':'Pit 1 · West Exit',yaw)
}

function tree(box,x,y,i){
  const h=3.35+.57*Math.sin(i*2.7)
  box.shadow(x,y,-.08,6.5,6.5)
  box.round(x,y,h/2,.32,.30,h,'#725842',0,0,10)
  for(let j=0;j<5;j++){
    const a=i+j*2.4,u=Math.cos(a),v=Math.sin(a)
    limb(box,x,y,0,a,[0,0,h*.54],[1.2,0,h+.35],.135,'#6b5441',10)
    box.mesh('foliage',x+u*1.24,y+v*1.24,h+.52+j*.29,3.5,2.95,2.6+j*.14,
      ['#287866','#408d62','#5aa560','#84ba51','#b5ce59'][j],a,.19,0)
  }
  box.mesh('foliage',x,y,h+2.08,3.9,3.6,3.4,'#99c853',i,.12,0)
}

// All ground-level extents come from the same footprints used for swept collision.
function entrance(box,fixtures,west,east,end,mid){
  const brass='#bd955a', timber='#986841', water='#6bc4dd'
  if(west){
    box(west/2,mid,.009,west,12,.018,'#c4beb0',0,0,2)
    box(west/2,mid,4.48,west,12,.24,steel)
    for(const y of [mid-6,mid+6])box(west/2,y,4.34,west,.22,.1,lamp)
    // Recess the sign above the lobby so both lines fit the 45° lens from the west walk.
    const board=west/2+.45
    for(const y of [mid-2,mid+2])box(board,y,4.2,.06,.06,.36,steel)
    box(board,mid,3.35,.26,5.3,1.38,enamel)
    box.sign(board+.15,mid,3.35,5.1,'西侧出口 · 往三号坑 / 二号坑','West Exit · Pits 3 / 2',-Math.PI/2)
    box.sign(board-.15,mid,3.35,3.5,'返回一号坑','Return to Pit One',Math.PI/2)
  }
  const center=(east+end)/2
  box(center,mid,.009,end-east,14,.018,'#cfb999',0,0,2)
  box(center,mid,4.47,end-east,14,.26,'#b77a4e',0,0,10)
  for(let j=0;j<30;j++)box(center,mid-6.78+j*.468,4.328,end-east,.081,.055,'#dd9f63',0,0,10)
  for(const offset of [-6,-3,0,3,6])box(center,mid+offset,4.30,7.6,.095,.06,lamp)
  for(const [y,d,text] of [[mid-4.3,4.6,'入口'],[mid+2.3,8.6,west?'东端服务出口':'出口']]){
    box(east,y,3.25,.54,d,.62,enamel)
    for(const side of [-1,1]){
      box(east+side*.28,y,3.52,.02,d,.05,lamp)
      sign(box,east+side*.31,y,3.22,text,-side*Math.PI/2)
    }
  }
  for(const {kind,label,bounds:[l,n,r,s]} of fixtures){
    const x=(l+r)/2,y=(n+s)/2,w=r-l,d=s-n
    if(kind==='door'){
      box.pane(x,y,2,d,4,Math.PI/2)
      for(const edge of [n+.04,s-.04])box(x,edge,2,.09,.065,4,brass,0,0,3)
      box(x,y,1.07,.09,d,.064,brass,0,0,3)
      box(x,y,.05,w,d,.1,brass,0,0,3)
    }else if(kind==='facade'){
      box(x,y,2,w,d,4,'#bbb6a6',0,0,15)
    }else if(kind==='grove'){
      box(x,y,.26,w,d,.52,'#a19c90',0,0,2)
      box(x,y,.54,w-.23,d-.23,.12,'#695342',0,0,1)
      for(let i=0;i<4;i++)tree(box,l+2.5+5*i,y,i)
      for(let i=0;i<32;i++){
        const u=l+.48+i*.61,v=y+Math.cos(i*1.7)*1.05
        box.mesh('foliage',u,v,.82,1.12,.94,.96,i%3?'#658049':'#849a54',i,0,0)
      }
    }else if(kind==='stone_seat'){
      for(const k of [-1,1])box(x+k*.79,y,.18,.29,d-.1,.36,'#887f73',0,0,2)
      box.mesh('bevelBox',x,y,.425,w,d,.15,'#d5cfc2',0,0,2)
    }else if(kind==='bollard'){
      box.round(x,y,.35,w,d,.7,'#827e75',0,0,2)
      box.round(x,y,.61,w+.01,d+.01,.053,brass,0,0,3)
    }else if(kind==='wayfinding'){
      for(const k of [-1,1])box(x,y+k*1.27,1,.13,.13,2,steel)
      box(x,y,1.95,w,d,.96,enamel)
      box.sign(r+.01,y,1.95,3.4,'往三号坑 80m · 二号坑 150m','To Pit 3 & Pit 2 →',-Math.PI/2)
      box.sign(l-.01,y,1.95,3.4,'返回一号坑西出口','Return to Pit 1 · West Exit',Math.PI/2)
    }else if(kind==='pier'){
      box(x,y,1.47,w,d,2.94,steel)
      box.shadow(x,y,.018,w*3.1,d*3.1)
      box(x,y,2.82,w+.024,d+.024,.12,brass)
    }else if(kind==='rail'){
      for(const u of [l+.06,r-.06])box.round(u,y,.51,.115,d,1.02,steel)
      box(x,y,.88,w,.05,.13,enamel)
    }else if(kind==='gate'){
      box.profile('softBox',x,y,.5,w,d,1,'#76abae',0,0,3)
      box.mesh('softBox',x,y,1.018,w,.35,.117,steel,0,0,3)
      box.mesh('softBox',x,y,.12,w+.005,d+.008,.13,enamel,0,0,0)
      box.mesh('softBox',x,y,.919,w+.005,d+.006,.04,brass,0,0,0)
      box.shadow(x,y,.018,w*2,d*3.7)
      for(const side of [-1,1]){
        box.mesh('softBox',x+side*.46,y,1.079,.208,.219,.019,'#76fbd1',0,0,0)
        box.mesh('softBox',x+side*(w/2-.013),y,.687,.048,.166,.184,enamel,0,0,0)
        box.round(x+side*w/2,y,.69,.089,.089,.036,'#99ffee',Math.PI/2,Math.PI/2)
      }
    }else if(kind==='beacon'){
      box.round(x,y,1.35,w,d,2.7,steel)
      box.shadow(x,y,.018,.88,.88)
      // Cantilever keeps the radio at the centre line and the accessible aisle clear.
      box(x,(y+mid)/2,2.73,.09,mid-y,.06,brass)
      box.round(x,mid,2.61,.2,.2,.18,'#faf1d7')
      box.round(x,mid,2.51,.09,.09,.02,'#6cebc3')
      box.mesh('softBox',x,y,2.22,.38,2.24,.603,enamel,0,0,0)
      for(const side of [-1,1])sign(box,x+side*.2,y,2.22,label,-side*Math.PI/2)
    }else if(kind==='kiosk'){
      box(x,n+.07,1.32,w,.14,2.64,timber,0,0,10)
      for(let u=l+.09;u<r;u+=.165)box(u,n+.16,1.32,.069,.048,2.61,'#c28350',0,0,10)
      // Framed terracotta portrait against an ochre sun, inside the kiosk.
      const px=x-.92,py=n+.21
      box(px,py,1.82,1.02,.048,1.33,'#e4b96e')
      box(px,py+.03,1.82,.953,.019,1.264,enamel)
      box.round(px,py+.048,1.985,.774,.774,.02,'#f8b653',0,Math.PI/2)
      box.mesh('tunicTorso',px,py+.08,1.517,.177,.72,.464,'#cb6c3e',Math.PI/2)
      box.mesh('warriorHead',px,py+.084,1.92,.211,.418,.519,'#edaf72',Math.PI/2)
      box.mesh('crown',px,py+.076,2.224,.165,.45,.24,soot,Math.PI/2)
      for(const u of [-.24,0,.24])box(px+u,py+.047,1.252,.18,.015,.032,'#f3c57a')
      for(const u of [l+.09,r-.09])box(u,y,1.32,.18,.18,2.64,steel)
      box(x,y,2.7,w+.35,d+.45,.12,'#b85530')
      box(x,s-.3,.5,w,.6,1,timber,0,0,10)
      box(x,s-.31,1.045,w,.62,.09,'#f2d7ae')
      box(x+.8,y-.38,.98,1,.75,1.96,'#dae4e1')
      box(x+.8,y,1.42,.84,.03,.87,'#477c87')
      sign(box,x,s+.055,2.36,label)
    }else if(kind==='vending'){
      box(x,y-.055,1,w,d-.11,2,enamel)
      box(x-.07,s-.095,1.24,.77,.04,1.24,'#b6deec')
      for(let i=0;i<4;i++){
        const z=.67+.29*i
        box(x-.07,s-.045,z,.77,.09,.023,steel)
        for(let j=0;j<5;j++){
          const u=x-.37+j*.15
          box.round(u,s-.048,z+.12,.087,.087,.20,water)
          box.round(u,s-.048,z+.23,.052,.052,.02,'#17437c')
        }
      }
      box(x+.42,s-.061,1.4,.12,.105,.21,lamp)
      box(x,s-.065,.32,.62,.1,.21,'#142932')
    }else if(kind==='fountain'){
      box(x,y,.4,w,d,.8,steel)
      box(x,y,.84,w,d,.08,'#b5cacf')
      box.round(x,y,.89,.56,.56,.02,'#4e6976')
      box(x,y+.34,1.08,.08,.08,.4,brass)
      box(x,y+.2,1.28,.08,.36,.055,brass)
    }else if(kind==='bench'){
      for(const side of [-1,1])box(x+side*.76,y,.207,.12,.51,.414,steel)
      for(let i=0;i<4;i++)box(x,n+.07+.14*i,.45,w,.119,.072,timber)
      for(let i=0;i<3;i++)box(x,s-.04,.54+.15*i,w,.08,.13,timber)
    }else if(kind==='bin'){
      box.profile('softBox',x,y,.45,w,d,.9,enamel)
      box.mesh('softBox',x,y,.88,w+.013,d+.013,.094,brass,0,0,3)
      box.mesh('softBox',x,y,.927,w*.68,d*.68,.016,'#192325',0,0,0)
      box.shadow(x,y,.018,w*2,d*2)
    }else if(kind==='guide'){
      const side=y<mid?1:-1
      box(x,y,.57,.15,.18,1.14,steel)
      box(x,y,1.5,w,.14,1.19,enamel)
      sign(box,x,y+side*.1,1.84,label,side>0?0:Math.PI)
      box(x-.59,y+side*.08,1.3,.72,.02,.5,brass)
      for(let i=0;i<5;i++)box(x+.4,y+side*.08,1.48-i*.087,1.09-i*.053,.02,.02,'#dcd4b8')
    }
  }
}

export function roomBounds(room){
  return room.bounds || room.rect || [room.x_m,room.y_m,room.x_m+room.width,room.y_m+room.depth]
}
export function scene(venue){
  const out=[], box=boxes(out), roof=[], ceiling=boxes(roof), groups=new Map()
  const {width:w,depth:d,ceiling_h:h}=venue.bounds_m, config=venue.scene_3d
  const floor=config.floor_color, pit=config.archetype==='pit_hall'
  const slab=(x,y,width,depth,z=0)=>box(x+width/2,y+depth/2,z-.14,width,depth,.28,floor,0,0,2)
  const plazas=pit?venue.zones.filter(z=>z.id==='west_plaza'||z.id==='east_plaza'):[]
  const edgeH=pit?h*.5:h
  for(const y of [-.11,d+.11])box(w/2,y,edgeH/2,w,.22,edgeH,'#b5aa93',0,0,15)
  if(!pit)for(const x of [-.1,w+.1])box(x,d/2,h/2,.2,d,h,'#e6ddcc',0,0,15)
  if(pit){
    const [l,n,r,s]=config.pit_rect, bottom=-config.pit_depth_m
    const mid=(n+s)/2
    const west=venue.zones.find(z=>z.id==='outside'&&z.bounds[2]<=l)?.bounds[2]??0
    const east=venue.zones.find(z=>z.id==='east')?.bounds[2]??w
    for(const {bounds} of plazas){
      plaza(box,bounds)
      const [l,n,r,s]=bounds,x=l<0?r-.08:l+.08
      // The middle sections below 4 m are the solid facade fixtures, glass and open doors.
      for(const [a,b] of [[0,n],[s,d]])box(x,(a+b)/2,2,.16,b-a,4,'#bbb6a6',0,0,15)
    }
    if(config.fixtures)entrance(box,config.fixtures,west,east,w,mid)
    for(const [x,y,X,Y] of config.hall_walls||[]){
      box((x+X)/2,(y+Y)/2,2.3,X-x,Y-y,4.6,'#e4dbcc',0,0,15)
    }
    slab(west,0,l-west,d);slab(r,0,(west?east:w)-r,d)
    slab(l,0,r-l,n);slab(l,s,r-l,d-s)
    box(w/2,d/2,bottom-.1,w,d,.2,'#827f78',0,0,7)
    function post(x,y,height=1.04){
      box.round(x,y,height/2,.07,.07,height,steel)
      box.round(x,y,height-.076,.083,.083,.05,'#cd9350',0,0,3)
      box.round(x,y,.045,.126,.126,.087,enamel)
      box.shadow(x,y,0,.49,.47)
    }
    for (const x of [l,r]) {
      for(let i=0;i<5;i++)box(x+(x===l?1:-1)*(.09+.09*i),(n+s)/2,-i-.5,.18+.18*i,s-n,1,'#a78661',0,0,1)
      // Keep the east handrail on the platform side of the lip, below the
      // sight line from the accessible viewing position to the horses.
      const rail=x===r?r+.17:l,height=x===r?.94:1.04
      for(let y=n;y<=s;y+=1.2)post(rail,y,height)
      box.pane(rail,(n+s)/2,height/2,s-n,height-.09,Math.PI/2)
      for(const z of [.08,height])box.round(rail,(n+s)/2,z,.084,.084,s-n,z>.5?'#916143':steel,0,Math.PI/2,3)
    }
    for(const y of [n,s]){
      for(let i=0;i<5;i++)box((l+r)/2,y+(y===n?1:-1)*(.09+.09*i),-i-.5,r-l-.18*(i+1)*2,.18+.18*i,1,'#9b7a5b',0,0,1)
      for(let x=l+1.2;x<r-.3;x+=1.2)post(x,y)
      box.pane((l+r)/2,y,.52,r-l,.95,0)
      for(const z of [.08,1.04]) box.round((l+r)/2,y,z,.084,.084,r-l,z>.5?'#916143':steel,Math.PI/2,Math.PI/2,3)
    }
    const roof=y=>h*(1-.5*(2*y/d-1)**2)
    for(let i=0;i<24;i++){
      const y=i*d/24, delta=d/24, dy=roof(y+delta)-roof(y)
      const z=roof(y)+dy/2, tilt=Math.atan2(dy,delta), span=Math.hypot(delta,dy)
      ceiling(w/2,y+delta/2,z,w,span+.03,.13,i%5===2?'#e5f9ff':'#e8d5af',0,tilt,i%5===2?17:10)
      ceiling(w/2,y,z-dy/2-1.22,w,.11,.12,steel)
      for(let x=0;x<=w;x+=10){
        for(const dz of [.18,1.22])ceiling(x,y+delta/2,z-dz,.18,span+.06,.18,steel,0,tilt)
        const rise=dy+(i%2?1.04:-1.04)
        ceiling(x,y+delta/2,z-.7,.12,Math.hypot(delta,rise),.12,steel,0,Math.atan2(rise,delta))
      }
      // Over-door panels meet the high edge of each pitched roof segment.
      if(west)for(const x of [west,east]){
        const top=z+Math.abs(dy)/2
        box(x,y+delta/2,(top+4.6)/2,.16,delta,top-4.6,'#e4dbcc',0,0,15)
      }
      for(const x of [0,w]){
        const start=plazas.length?4:0
        box(x===0?-.075:w+.075,y+delta/2,(z+start)/2,.15,delta,z-start,'#bbb6a6',0,0,15)
      }
    }
    for(let x=1;x<w;x+=10) for(const y of [-.22,d+.22]){
      box.round(x,y,h*.25,.45,.44,h*.5,steel)
      box(x+4.5,y<0?.13:d-.13,h*.395,9.4,.25,3,'#d4edff',0,0,17)
      box(x+4.5,y<0?.13:d-.13,h*.395,9.5,.29,.14,steel)
    }
    // Narrow cutaway plinth and landscaped verges outside the hall footprint.
    box(w/2,d/2,bottom-.56,w+3,d+21,.77,'#416c74')
    box(w/2,d/2,bottom-1.06,w+3.25,d+21.25,.26,'#e9ab60')
    for(const side of [-1,1]){
      const wall=side<0?0:d
      box(w/2,wall+side*5.1,bottom/2-.16,w,10.2,-bottom-.16,'#ac7152')
      box(w/2,wall+side*5,bottom+.19,w,10,.46,'#775242')
      box(w/2,wall+side*5,-.22,w,10,.29,'#82b97f')
      for(let i=0;i<38;i++){
        tree(box,4+i*6.8,wall+side*(4.9+1.2*Math.sin(i*5)),i)
        box.mesh('foliage',6+i*6.8,wall+side*7,-.04,5.6,3.3,2.6,i%2?'#3c9871':'#add258',i,.12,0)
      }
      // A deep teal dado and hanging silk panels break up the long window bay.
      box(w/2,wall-side*.05,.52,w,.10,1.04,'#38616a')
      for(const z of [1.04,6.99,10.3])box(w/2,wall-side*.15,z,w,.3,.108,'#cf9651',0,0,3)
      for(let x=15;x<w-5;x+=20){
        const y=wall-side*.15
        box(x,y,4.82,2.42,.063,4.21,x%40===15?'#865343':'#405b5b')
        for(const z of [2.86,6.79])box(x,y,z,2.45,.09,.104,'#efb561')
        for(const [r,tint] of [[1.55,'#c6a378'],[1.32,'#81503e'],[.78,'#d6b382']])
          box.round(x,y-side*(.1-.034*r),4.93,r,r,.041,tint,0,Math.PI/2)
        box(x,y-side*.11,4.93,.32,.05,.32,'#784f42')
      }
    }
    pitHall(box,config,groups,bottom)
    box(east-.35,mid+3,4.06,.06,3.65,3.65/4,enamel)
    box.sign(east-.39,mid+3,4.06,3.65,'饮水与休息区','Water & seating',Math.PI/2)
    if(west)box.sign(east-.10,mid,8.1,21,'秦兵马俑一号坑','Terracotta Army · Pit One',Math.PI/2)
    for(let x=l+2;x<east;x+=18){
      for(const y of [n-1,s+1]){
        box(x,y,8.08,.18,.18,6.8,steel)
        box.round(x,y,4.74,.39,.39,.29,steel)
        box.round(x,y,4.58,.32,.32,.045,lamp)
      }
      for(const side of [-1,1])box.pane(x,mid+side*24,4,5.8,22,0,13,side*.62)
    }
    for(const y of [n-1,s+1])for(let x=20;x<r;x+=20){
      box(x,y,.003,8,.08,.006,'#d7bc75')
      box(x+4.06,y,.003,.12,.42,.006,'#ead499')
    }
  }else{
    slab(0,0,w,d)
    ceiling(w/2,d/2,h,w,d,.2,'#f1ecdc')
    for(const y of [.04,d-.04])box(w/2,y,.12,w,.08,.24,'#554537')
    for(const [x,y,X,Y] of config.partition_walls||[]){
      const edge=y===0?Y:y
      for(const u of [x-.03,X+.03]){
        box(u,(y+Y)/2+(y===0?-.09:.09),.12,.06,Y-y-.18,.24,'#554537')
        box(u,edge+(y===0?-.09:.09),1.72,.06,.18,3.44,steel)
      }
      if(y===0)box((x+X)/2,d/2,3.53,X-x+.12,d-2*Y,.18,steel)
      box((x+X)/2,(y+Y)/2,h/2,X-x,Y-y,h,'#e5d6bc',0,0,15)
    }
    for(const room of config.rooms||[]){
      const [x,y,X,Y]=roomBounds(room)
      if(!config.partition_walls?.length) for(const u of [x,X]) for(const v of [y,Y]){
        const dx=(X-x)/2-1.25,dy=(Y-y)/2-1.25
        box(u+Math.sign(X+x-2*u)*dx/2,v,h/2,dx,.16,h,'#e5d6bc',0,0,15)
        box(u,v+Math.sign(Y+y-2*v)*dy/2,h/2,.16,dy,h,'#e5d6bc',0,0,15)
      }
      for(const v of [y+3,(y+Y)/2,Y-3]){
        ceiling((x+X)/2,v,h-.17,X-x-2,.85,.14,'#877963')
        ceiling((x+X)/2,v,h-.26,X-x-2,.45,.04,lamp)
      }
      if(room.name) sign(box,(x+X)/2,y+.026,2.65,room.name)
    }
    for(const item of config.landmarks){
      const {x_m:x,y_m:y}=item
      const width=CASE_HALF*2
      box.shadow(x,y,0,2.75,2.75)
      box(x,y,.48,width,width,.96,'#423731')
      box(x,y,1,width,width,.08,'#baaa89')
      for(const a of [-.65,.65])for(const b of [-.65,.65])
        box(x+a,y+b,1.67,.03,.03,1.26,'#92a6a2',0,0,3)
      box.pane(x,y,2.34,width,width,0,4,0)
      for(const side of [-1,1]){
        box.pane(x+side*CASE_HALF,y,1.69,width,1.3,Math.PI/2)
        box.pane(x,y+side*CASE_HALF,1.69,width,1.3,0)
      }
      box(x,y,2.295,1.18,1.18,.01,lamp)
      const label=item.name||item.label||'展品'
      if(/织|画/.test(label)){
        box(x,y,1.63,1.1,.06,1.18,'#453628')
        for(let i=0;i<26;i++){
          const rise=.51+.27*Math.sin(i*.27)+.12*Math.sin(i*1.37)
          box(x+(i-12.5)*.039,y+.04,1.64,.039,.02,1.06,'#e7ca98')
          box(x+(i-12.5)*.039,y+.055,1.11+rise/2,.039,.01,rise,/织/.test(label)?(i%2?'#904429':'#b28754'):'#52706b')
        }
      }else if(/佛/.test(label)){
        for(const [z,w,h] of [[1.19,.89,.3],[1.62,.54,.56],[2.06,.33,.32]])
          box.round(x,y,z,w,w*.76,h,'#ae884a',0,0,3)
      }else{
        const color=item.color||(/青铜/.test(label)?'#537361':/玉/.test(label)?'#b1c9a1':'#709792')
        const profile=[.46,.49,.63,.77,.82,.83,.79,.72,.53,.34,.32,.4]
        profile.forEach((size,i)=>box.round(x,y,1.04+(i+.5)*.085,size,size,.085,
          i===1||i===8?'#bd995d':color,0,0,3))
      }
      sign(box,x,y+CASE_HALF+.026,.74,label)
    }
  }
  return {building:out,roof,groups:[...groups.values()],outdoors:plazas.length>0,displays:pit?[]:config.landmarks}
}

// Anchor walkers in venue coordinates. Only visibility, never identity or heading,
// depends on the viewer. Cache spatial cells, not per-frame projections.
const population=new WeakMap()
function streetCell(venue,seed,i,j){
  let grid=population.get(venue)
  if(!grid||grid.seed!==seed)population.set(venue,grid={seed,cells:new Map()})
  const key=i+','+j
  if(grid.cells.has(key))return grid.cells.get(key)
  const cell=[]
  grid.cells.set(key,cell)
  let bits=seed^Math.imul(i,73856093)^Math.imul(j,19349663)
  const rand=()=>((bits=Math.imul(bits,1664525)+1013904223)>>>0)/4294967296
  for(let n=0;n<12;n++){
    const x=i*6+6*rand(),y=j*6+6*rand()
    if(!walkable(venue,x,y))continue // Never project a pit sample onto a rail.
    const alongX=y<5||y>67||x<8||x>253
    const dir=rand()<.5?1:-1,dx=alongX?dir:0,dy=alongX?0:dir
    const start={x_m:x,y_m:y}
    const clear=(u,v)=>connected(venue,start,{x_m:x+u,y_m:y+v})
    let length=rand()<.55?2+2*rand():0
    if(length&&!clear(dx*length,dy*length))length=0
    const heading=length?Math.atan2(dy,dx):Math.atan2(36-y,130-x)
    cell.push({x,y,dx,dy,length,heading,offset:rand()*20,threshold:rand(),id:bits>>>0})
  }
  return cell
}

function ordinaryVisitors(venue,p,t,seed,density,box,dots,colors){
  const candidates=[]
  const col=Math.floor(p.x_m/6),row=Math.floor(p.y_m/6)
  for(let i=col-4;i<=col+4;i++)for(let j=row-4;j<=row+4;j++){
    for(const v of streetCell(venue,seed,i,j)){
      if(v.threshold>density)continue
      const duration=v.length/.8,cycle=(t+v.offset)%(2*(duration+2))
      const back=cycle>=duration+2,leg=cycle%(duration+2)
      const travelled=Math.min(v.length,leg*.8)
      const s=back?v.length-travelled:travelled
      let x=v.x+v.dx*s,y=v.y+v.dy*s
      let d=Math.hypot(x-p.x_m,y-p.y_m)
      if(d>20)continue
      // Ease to the free side of the aisle without moving the observer.
      if(d<1.1){
        const side=(x-p.x_m)*v.dy-(y-p.y_m)*v.dx<0?-1:1
        const f=1-d/1.1,shift=side*.85*f*f*(3-2*f)
        for(const offset of [shift,-shift]){
          const u=x+v.dy*offset,w=y-v.dx*offset
          if(connected(venue,{x_m:x,y_m:y},{x_m:u,y_m:w})){x=u;y=w;break}
        }
        d=Math.hypot(x-p.x_m,y-p.y_m)
        if(d<.55)continue
      }
      candidates.push({x,y,d,id:v.id,a:v.heading+(back&&v.length?Math.PI:0),
        moving:leg<duration,stride:leg<duration?Math.sin(Math.PI*travelled/.62):0})
    }
  }
  candidates.sort((a,b)=>a.d-b.d||a.id-b.id)
  for(const {x,y,d,id,a,stride,moving} of candidates){
    if(dots.length>=52)break
    if(dots.some(([u,v])=>(u-x)**2+(v-y)**2<.62**2))continue
    dots.push([x,y])
    const height=1.72+.14*Math.cos(id),color=colors[id%colors.length]
    box.shadow(x,y,.018,1.04,.85)
    visitor(box,x,y,a,color,id,stride,height,t,d,moving)
  }
}

export function crowds(venue,p,t,agents=[],near,crowdOpts=undefined){
  const out=[], dots=[], box=boxes(out)
  const density=p.crowd_density??0, label=(p.facing||'')+(p.note||'')
  const railClear=/贴栏杆|栏杆前|前排看|挤到前排/.test(label)
  const fixed=venue.venue_id==='pit1'&&crowdOpts?.version==='pit1_s25'
  const wall=!railClear&&(/背对|人墙|crowd_wall|堵/.test(label)||(!fixed&&density>=.84))
  if(density<=0&&near==null&&!wall)return {out,dots}
  const yaw=(p.yaw_deg??0)*Math.PI/180,c=Math.cos(yaw),s=Math.sin(yaw)
  const clearCos=Math.cos(48*Math.PI/180)
  const colors=['#3c78ac','#e85249','#ffae29','#fbe5bf','#45bea6','#be4965',
    '#ff8048','#7299e4','#ffe09e','#9875bd','#30a599','#2a4b78','#ed6861']
  function person(x,y,a,i,moving=false){
    if(dots.length>=52)return
    const point=project(venue,x,y)
    if(!point||Math.hypot(point[0]-x,point[1]-y)>2)return
    ;[x,y]=point
    // Use a stable direction for exact coincidences. Resolve locally, then
    // drop the visitor if a wall or a dense group leaves no safe space.
    for(let pass=0;pass<4;pass++){
      let changed=false
      function separate(u,v,min){
        const d=Math.hypot(x-u,y-v)
        if(d>=min)return
        const theta=d?Math.atan2(y-v,x-u):a+Math.PI/2
        x=u+(min+.0001)*Math.cos(theta);y=v+(min+.0001)*Math.sin(theta)
        changed=true
      }
      separate(p.x_m,p.y_m,.78)
      for(const [u,v] of dots)separate(u,v,.62)
      if(!changed)break
      const q=project(venue,x,y)
      if(!q)return
      ;[x,y]=q
    }
    if(!walkable(venue,x,y)||Math.hypot(x-p.x_m,y-p.y_m)<.78||
      dots.some(([u,v])=>Math.hypot(x-u,y-v)<.62))return
    // Projection and separation can move even scripted groups into the view.
    if(railClear&&(x-p.x_m)*c+(y-p.y_m)*s>clearCos*Math.hypot(x-p.x_m,y-p.y_m))return
    dots.push([x,y])
    box.shadow(x,y,.018,1.04,.85)
    const sway=moving?0:.017*Math.sin(t*1.34+i)
    visitor(box,x-sway*Math.sin(a),y+sway*Math.cos(a),a,colors[i%colors.length],i,
      moving?Math.sin(t*5+i):0,1.72+.14*Math.cos(1.34*i-2.5),wall?0:t,Math.hypot(x-p.x_m,y-p.y_m),moving)
  }
  for(const [i,g] of agents.entries()){
    if(g.duration_s && (t<g.t_s || t>=g.t_s+g.duration_s)) continue
    const path=g.waypoints||g.path||[g]
    const j=path.findIndex(k=>k.t_s>t), a=path[j<0?path.length-1:Math.max(0,j-1)], b=path[j]||a
    if(!a || !Number.isFinite(a.x_m)) continue
    const dx=b.x_m-a.x_m,dy=b.y_m-a.y_m,moving=dx!==0||dy!==0
    const f=moving?(t-a.t_s)/(b.t_s-a.t_s):0,drift=moving?(g.radius_m||0):0
    const x=a.x_m+dx*f+Math.cos(t*.32)*drift*.36
    const y=a.y_m+dy*f+Math.sin(t*.26)*drift*.25
    for(let k=0;k<Math.min(g.count||(g.radius_m?6:1),48);k++)
      person(x+.7*(k%4),y+.7*Math.floor(k/4),Math.atan2(dy,dx),i+k,moving)
  }
  if(fixed&&!wall&&!railClear){
    ordinaryVisitors(venue,crowdOpts.origin??p,t,crowdOpts.seed,density,box,dots,colors)
    return {out,dots}
  }
  const count=Math.min(52,Math.max(wall?(near==null?21:10):0,
    Array.isArray(near)?near.length+Math.round(density*12):Number(near??Math.round(density*34))))
  const front=railClear?0:wall?Math.min(21,count):Math.round(count*.7)
  for(let i=0;i<count&&dots.length<52;i++){
    let u,v,heading=yaw
    if(i<front&&wall){
      const row=Math.floor(i/7)
      u=.93+row*.78+.04*Math.sin(i*4)
      v=(i%7-3)*.68+(row%2)*.31
      heading+=.15*Math.sin(i)
    }else if(i<front){
      // Stagger four lanes moving in opposite directions down the corridor.
      const lane=i%4,dir=lane%2?1:-1
      u=1.2+((Math.floor(i/4)*1.19+lane*.67+dir*t*.46)%9.8+9.8)%9.8
      v=(lane-1.5)*.93+.14*Math.sin(i*2+t*.6)
      if(dir<0)heading+=Math.PI
    }else{
      const j=i-front,side=j%2?1:-1,k=Math.floor(j/2)
      const rear=railClear?k%3===2:k%2===1
      const angle=side*(rear?135+k*29%45:72+k*37%51)*Math.PI/180
      const radius=rear?1.22+Math.floor(k/2)*1.13%3.6:(railClear?.91:1.2)+k*.83%3+.1*(i%2)
      u=radius*Math.cos(angle);v=radius*Math.sin(angle)
      heading+=side*.25
    }
    person(p.x_m+u*c-v*s,p.y_m+u*s+v*c,heading,i,!wall&&!railClear&&i<front)
  }
  return {out,dots}
}

const translations={
  '入口':'Entrance','出口':'Exit','东端服务出口':'East services & exit','入口 580':'Entrance 580','出口 585':'Exit 585','饮水小卖部':'Refreshments',
  '修复流程':'Conservation','过洞结构':'Passage structure','步兵方阵':'Infantry','前锋队列':'Vanguard',
  '青釉罐展柜':'Celadon jar','织锦展柜':'Brocade','山水画展柜':'Landscape',
  '陶器厅':'Ceramics','织物厅':'Textiles','书画厅':'Painting & calligraphy'
}
function sign(box,x,y,z,label,a=0){
  box.sign(x,y,z,Math.max(1.22,label.length*.35),label,translations[label]||'Exhibition',a)
}

// Place a limb between two joints in the figure's forward / lateral / height frame.
function limb(box,x,y,z,a,from,to,width,color,material,shape='capsule'){
  const [u,v,h]=from,[U,V,H]=to,c=Math.cos(a),s=Math.sin(a)
  const horizontal=Math.hypot(U-u,V-v)
  box.mesh(shape,x+(c*(U+u)-s*(V+v))/2,y+(s*(U+u)+c*(V+v))/2,z+(h+H)/2,
    width,width,Math.hypot(horizontal,H-h)+width*.32,color,a+Math.atan2(U-u,v-V),Math.atan2(horizontal,H-h),material)
}

// Same rig at all distances. Drop small accessories before simplifying silhouettes.
// Work in metres on a 1.72 m figure, then scale the entire outfit and stride together.
function visitor(box,x,y,a,color,i,stride,height,time,distance,moving){
  const size=height/1.72,c=Math.cos(a),s=Math.sin(a),close=distance<9
  const style=i%8,outfit=Math.floor(i/8)%5
  const skin=['#ffc595','#f5ac81','#d58c64','#ffd1a7','#e7a37b'][i%5]
  const hair=['#422636','#673625','#332435','#aa542d','#342638','#724432','#263044'][i%7]
  const jeans=['#394972','#426586','#564261','#93604c','#304563'][Math.floor(i/5)%5]
  const cream='#fff1d1',ink='#233453',accent=['#ffb332',cream,'#f56a4a','#60cab4'][Math.floor(i/3)%4]
  const phase=(i%71)*1.8,breath=.009*Math.sin(time*2+phase)
  const pose=moving?0:i%5+1
  const lean=pose===1?.094:0, shoulder=1.207+breath,hip=.775
  const part=(shape,u,v,h,w,d,t,tint,turn=0,tilt=0,mat=tint===skin||tint===hair?0:11)=>
    box.mesh(shape,x+size*(c*u-s*v),y+size*(s*u+c*v),size*h,size*w,size*d,size*t,tint,a+turn,tilt,mat)
  const link=([u,v,h],[U,V,H],r,tint)=>{
    const xy=Math.hypot(U-u,V-v)
    part('capsule',(u+U)/2,(v+V)/2,(h+H)/2,r,r,Math.hypot(xy,H-h)+r*.32,tint,
      Math.atan2(U-u,v-V),Math.atan2(xy,H-h))
  }
  const headTurn=.185*Math.sin(time*1.19+phase)+(pose===4?.28:0)
  const hc=Math.cos(headTurn),hs=Math.sin(headTurn)
  const head=(shape,u,v,z,w,d,h,tint,tilt=0,mat)=>
    part(shape,.024+lean+u*hc-v*hs,u*hs+v*hc,1.51+breath+z,w,d,h,tint,headTurn,tilt,mat)
  const dress=outfit===2,bag=outfit===0||outfit===3
  for(const side of [-1,1]){
    const v=.116*side,step=side*stride*.197,ankle=.114+Math.max(0,-step)*.16
    const angle=Math.atan2(step,hip-ankle)
    part('trouser',step/2,v,(hip+ankle)/2,.214,.199,Math.hypot(step,hip-ankle)+.077,jeans,Math.PI/2,-angle)
    part('trainer',step+.042,v,ankle-.035,.29,.18,.151,outfit===4?ink:cream,side*.14)
    if(close){
      part('softBox',step+.042,v,ankle-.09,.29,.18,.046,cream,side*.14,0,0)
      part('laces',step+.042,v,ankle-.035,.29,.18,.151,outfit===4?cream:'#b3a188',side*.14,0,0)
      part('cylinder',step*.96,v,ankle+.071,.16,.16,.012,jeans,Math.PI/2,-angle)
      part('cylinder',step*.95,v,ankle+.048,.158,.154,.046,accent,Math.PI/2,-angle)
      box.shadow(x+size*(c*step-s*v),y+size*(s*step+c*v),.019,.49,.385)
    }
  }
  const layer=(shape,tint)=>part(shape,lean*.5,0,1+breath,.487,.373,.623,tint,Math.PI/2,lean*1.6)
  layer('jacket',color)
  if(dress)part('skirt',0,0,.727,.476,.584,.38,color)
  else part('cylinder',0,0,.72,.342,.435,.061,outfit===1?cream:color)
  part('capsule',.012+lean,0,shoulder+.103,.157,.164,.18,skin)
  part('pebble',lean-.04,0,shoulder+.067,.367,.401,.167,outfit===1?accent:color)
  if(close){
    if(outfit===1){
      part('softBox',lean+.16,-.097,shoulder-.044,.054,.108,.254,accent,0,-.21)
      part('cylinder',lean,0,shoulder+.09,.348,.401,.084,accent)
    }else if(!dress){
      layer('zipper','#ffe7be')
    }
    if(bag){
      layer('straps','#314365')
      for(const v of [-.126,.126])link([-.135+lean,v,1.19],[lean+.018,v,1.28],.044,ink)
    }else if(outfit===4){
      for(const v of [-.11,.11]){
        link([.114+lean,v,1.26],[.184+lean*.8,v,1.16],.026,ink)
        link([.184+lean*.8,v,1.16],[.218,v*.7,.987],.026,ink)
      }
      part('softBox',.207,0,.961,.09,.235,.155,ink,0,0,0)
      part('softBox',.207,-.069,1.044,.066,.058,.023,'#bbc1bd',0,0,3)
      part('cylinder',.257,0,.956,.126,.126,.05,'#ccd0c6',Math.PI/2,Math.PI/2,3)
      part('cylinder',.289,0,.956,.104,.104,.036,ink,Math.PI/2,Math.PI/2,3)
      part('pebble',.307,0,.956,.024,.082,.082,'#234b63',0,0,3)
      part('pebble',.318,.013,.975,.006,.021,.014,'#e6ffff',0,0,0)
    }else{
      for(const side of [-1,1]){
        const shoulderEnd=[lean+.13*side,-.153,1.246]
        const middle=[lean*.78+.177*side,-.078,1.15]
        const center=[lean*.5+.191*side,.035,.99]
        link(shoulderEnd,middle,.043,ink)
        link(middle,center,.043,ink)
        link(center,[.116*side,.21,.808],.043,ink)
      }
      part('softBox',0,.235,.797,.295,.117,.207,accent)
      part('softBox',0,.29,.848,.29,.029,.096,accent)
      part('pocketStitch',0,.306,.818,.006,.283,.006,cream,Math.PI/2,0,0)
      part('pebble',0,.308,.807,.05,.02,.05,ink,0,0,3)
    }
  }
  if(bag){
    part('pack',-.213+lean*.7,0,1.015,.242,.403,.503,ink)
    if(close){
      part('softBox',-.316+lean*.7,0,.927,.104,.316,.192,outfit===0?'#5679a3':'#bf6342')
      part('softBox',-.37+lean*.7,0,.971,.012,.274,.016,accent,0,0,3)
      part('pocketStitch',-.375+lean*.7,0,.952,.006,.301,.006,cream,0,0,0)
      part('softBox',-.379+lean*.7,.102,.947,.014,.023,.054,'#edb657',0,0,3)
      part('softBox',-.329+lean*.7,0,1.117,.021,.084,.07,'#ffc36d')
    }
  }
  for(const side of [-1,1]){
    const v=side*.265
    let elbow=[lean-.097*stride*side,v,1.001],hand=[.059-.194*stride*side,v,.751]
    if(!close&&pose===0){
      link([lean,side*.208,shoulder],hand,.176,color)
      part('pebble',...hand,.117,.105,.139,skin)
      continue
    }
    if(pose===1){elbow=[.21,v,.995];hand=[.445,v*.78,1.059]}
    if(pose===2){elbow=[.205,v,1.119];hand=[.38,side*.119,1.361]}
    if(pose===3&&side>0){elbow=[.192,.305,1.146];hand=[.29,.208,1.427]}
    if(pose===4&&side<0){elbow=[.239,-.296,1.18];hand=[.526,-.321,1.26]}
    if(pose===5){elbow=[-.15,v,.995];hand=[-.226,side*.045,.836]}
    link([lean,side*.19,shoulder],elbow,.189,color)
    link(elbow,hand,.145,dress?skin:color)
    if(close)part('pebble',...elbow,.163,.163,.174,color)
    part('pebble',...hand,.117,.105,.139,skin)
    if(close){
      const cuff=hand.map((u,j)=>u*.74+elbow[j]*.26)
      link(cuff,hand,.143,dress?skin:accent)
      if(pose===4&&side<0)link(hand,[.64,-.325,1.302],.047,skin)
    }
  }
  if(pose===2||pose===3){
    const [u,v,z,w,h]=pose===2?[.388,0,1.4,.224,.122]:[.308,.193,1.495,.113,.213]
    part('phoneHand',u,v,z,.031,w,h,ink,0,0,0)
    if(close){
      part('softBox',u-.017,v,z,.008,w-.016,h-.019,'#81cded',0,0,0)
      part('pebble',u+.017,v+w*.28,z+h*.27,.014,.031,.031,'#83a2d5')
    }
  }
  head('portrait',0,0,0,.356,.386,.361,skin,0,16)
  head('locks',-.007,0,.002,.391,.422,.379,hair)
  if(close){
    head('pebble',.17,0,-.051,.033,.043,.032,skin)
    for(const side of [-1,1]){
      head('pebble',.004,.186*side,-.04,.082,.076,.097,skin)
      head('pebble',.051,.177*side,.018,.097,.051,.133,hair)
    }
    head('pebble',.136,-.065,.113,.087,.219,.088,hair,.25)
    head('pebble',.128,.091,.118,.092,.166,.086,hair,-.48)
  }
  switch(style){
    case 0: // side-swept quiff
      head('pebble',.065,-.031,.164,.216,.309,.141,hair,.21)
      break
    case 1: // bob
      head('pack',-.114,0,-.065,.231,.44,.358,hair)
      for(const v of [-.178,.178])head('pebble',-.024,v,-.078,.213,.103,.307,hair)
      break
    case 2: // high ponytail
      head('pebble',-.226,0,-.015,.155,.165,.331,hair)
      head('pebble',-.175,0,.091,.139,.178,.144,accent)
      break
    case 3: // baseball cap
      head('pebble',0,0,.148,.435,.455,.202,color)
      head('pebble',.185,0,.113,.262,.368,.034,accent)
      head('pebble',0,0,.238,.046,.048,.028,accent)
      break
    case 4: // twin buns
      for(const v of [-.159,.159])head('pebble',-.065,v,.126,.171,.166,.161,hair)
      break
    case 5: // sun hat
      head('pebble',0,0,.112,.583,.575,.046,cream)
      head('pack',0,0,.151,.44,.448,.191,cream)
      head('cylinder',0,0,.147,.432,.449,.052,accent)
      break
    case 6: // curls
      for(let k=0;k<8;k+=close?1:2)head('pebble',.139*Math.cos(k*.785),.145*Math.sin(k*.785),.112+.017*Math.sin(k*2),.167,.167,.149,hair)
      break
    case 7: // knit cap
      head('pebble',-.025,0,.145,.427,.446,.238,accent)
      head('softBox',-.016,0,.107,.409,.419,.068,accent)
      head('pebble',-.068,0,.263,.098,.099,.095,cream)
  }
}

// Present-day excavation, not a reconstruction of the original polychromy.
// Share the same weathered finishes across all LODs, horses and fragments.
const clay=['#817b71','#77746e','#867e72','#7c766e','#8a8378','#78736a']
const cuirass=['#67625a','#635f59','#70685e','#625c54','#6d675e','#615d55']
const soot='#49453f',wood='#61564a',bronze='#5e5c54',leather='#514940'
function soldier(box,x,y,z,a,index,role='infantry'){
  const officer=role==='officer'||role==='general',driver=role==='driver',kneel=role==='kneel'
  const light=role==='archer',damaged=role==='repair',stage=index%4
  const variant=index%6,body=damaged&&stage===3?'#656059':clay[variant]
  const c=Math.cos(a),s=Math.sin(a),lift=kneel?-.43:officer?.13:0
  function part(shape,u,v,h,w,d,t,tint=body,material=5,tilt=0){
    box.mesh(shape,x+c*u-s*v,y+s*u+c*v,z+h+lift,w,d,t,tint,a,tilt,material)
  }
  const joint=(p,q,r,tint=body)=>limb(box,x,y,z,a,p,q,r,tint,5)
  for(const side of [-1,1]){
    const v=side*.115,foot=kneel?(side>0?.35:-.32):side*.049
    const knee=kneel?(side>0?[.32,v,.49]:[-.02,v,.1]):[foot*.5,v,.44]
    limb(box,x,y,z,a,[foot,v,.12],knee,.147,body,5,'puttee')
    joint(knee,[0,v,.85+lift],.188)
    part('clayBoot',foot+.046,v,.077-lift,.281,.136,.154,soot)
  }
  if(damaged&&stage===0)return
  part(light?'tunicTorso':'torsoArmor',0,0,1.035,.355,.462,.83,light?body:cuirass[variant],light?5:8)
  part('cylinder',0,0,.98,.37,.437,.078,leather)
  part('bevelBox',.182,0,.98,.043,.111,.064,bronze,3)
  if(!light&&!(damaged&&stage===1))part('lamellar',0,0,0,1,1,1,body,8)
  if(light){
    // Folded lapel on the unarmoured vanguard.
    limb(box,x,y,z,a,[.123,-.09,1.39],[.161,.062,1.24],.033,cuirass[variant],5)
    limb(box,x,y,z,a,[.161,.062,1.24],[.108,.137,1.03],.032,cuirass[variant],5)
  }
  for(const side of [-1,1]){
    if(damaged&&stage===1&&side===1)continue
    const elbow=[driver?.19:.04,side*.263,(driver?1.16:1.01)+lift]
    const grip=driver?[.48,side*.194,1.19+lift]:
      [[.31,side*.196,1.04],[.22,side*.156,side>0?1.30:.95],
       [.29,side*.054,1.12],[.125,side*.26,.81]][stage]
    if(!driver)grip[2]+=lift
    limb(box,x,y,z,a,[0,side*.222,1.354+lift],elbow,.169,body,5,'sleeve')
    const wrist=grip.map((v,k)=>v+(elbow[k]-v)*.17)
    limb(box,x,y,z,a,elbow,wrist,.132,body,5,'sleeve')
    part('clayFist',grip[0],grip[1],grip[2]-lift,.103,.101,.135,body,5,-side*.23)
    if(officer)for(const dz of [-.014,.014])
      part('capsule',.159,side*.123,1.31+dz,.041,.079,.022,clay[4],5,side*dz*23)
  }
  if(damaged&&stage===1)return
  part('capsule',0,0,1.466,.18,.193,.18)
  part('collar',0,0,1.431,.261,.293,.104,cuirass[variant])
  // About seven head lengths to the hairline, excluding the knot or crown.
  const width=[.183,.196,.179,.185,.199,.189][variant]
  part('warriorHead',.009,0,1.615,.228,width,.25+.004*(variant%3))
  part('warriorHair',.009,0,1.673,.223,width,.17,soot)
  if(officer)part(role==='general'||stage%2?'crown':'longCrown',-.027,0,1.793,.237,.206,stage%2?.178:.221,soot)
  else part('topknot',-.046,.042,1.787,.097,.088,.097+.009*(variant%3),soot)
  for(const side of [-1,1]){
    part('capsule',.108,side*.032,1.619,.009,.034,.006,soot,5,side*.12)
    if(variant%2||officer)part('capsule',.12,side*.026,1.565,.012,.053,.009,soot,5,-side*.23)
  }
  part('capsule',.122,0,1.551,.008,.04,.004,cuirass[variant])
  if(damaged&&stage===2){
    for(let j=0;j<3+(index>>2)%2;j++)part('cylinder',0,0,.78+j*.167,.405,.635,.046,'#a9a396',11)
    for(const side of [-1,1])part('box',-.24,side*.21,.72,.05,.047,1.44,'#c2c6c2',3)
    part('box',-.24,0,1.22,.054,.54,.06,steel,3)
  }
}

function chariot(box,x,y,z){
  box.shadow(x+1.8,y,z,7,4.4)
  for(const side of [-1,1]){
    const v=y+side*.98
    box.profile('spokedWheel',x,v,z+.75,1.5,1.5,.22,wood,0,Math.PI/2,10)
    box(x,y+side*.74,z+1.21,1.92,.1,.54,wood,0,0,10)
    box(x,y+side*.74,z+1.49,1.94,.11,.06,bronze,0,0,3)
    soldier(box,x-.37,y+side*.45,z+.94,0,side+4,'infantry')
    box.round(x,y+side*1.11,z+.75,.196,.196,.22,bronze,0,Math.PI/2,3)
  }
  soldier(box,x+.27,y,z+.94,0,2,'driver')
  box(x,y,z+.85,1.94,1.58,.18,wood,0,0,10)
  box(x-.92,y,z+1.23,.10,1.55,.58,wood,0,0,10)
  box(x+2.4,y,z+.79,4,.1,.12,wood,0,0,10)
  // Terminate the crossbar inside each outer horse. A short mortise joins
  // the pole under the beam so neither end projects into open space.
  const lanes=[-1.45,-.5,.5,1.45]
  box(x+4,y,z+.89,.14,lanes.at(-1)-lanes[0],.136,wood,0,0,10)
  box.mesh('bevelBox',x+4,y,z+.86,.17,.192,.185,bronze,0,0,3)
  for(const [i,offset] of lanes.entries()){
    const v=y+offset,tint=clay[i]
    box.round(x+4,v,z+.958,.145,.153,.184,bronze,0,0,3)
    const hand=[.75,Math.sign(offset)*.194,2.13],bit=[4.89,offset-Math.sign(offset)*.14,1.64]
    let last=hand
    for(let j=1;j<=6;j++){
      const t=j/6
      const point=hand.map((u,k)=>u+(bit[k]-u)*t)
      point[2]-=.15*4*t*(1-t)
      limb(box,x,y,z,0,last,point,.016,bronze,3)
      last=point
    }
    box.round(x+4.89,v,z+1.64,.275,.31,.058,bronze,0,0,3)
    box.profile('horseTrunk',x+3.7,v,z+1.14,.65,.71,1.66,tint,Math.PI/2,Math.PI/2,5)
    box.mesh('horseHeadNeck',x+4.43,v,z+1.67,1.15,.56,1.11,tint)
    box.mesh('capsule',x+2.82,v,z+.78,.16,.15,.94,soot,Math.PI/2,-.26)
    box.round(x+2.81,v,z+.71,.166,.158,.073,bronze,0,0,3)
    box.mesh('mane',x+4.43,v,z+1.775,1.15,.83,.746,soot)
    for(const side of [-1,1]){
      box.mesh('pebble',x+4.706,v+side*.193,z+1.979,.061,.029,.038,soot)
      box.mesh('pebble',x+4.982,v+side*.126,z+1.673,.053,.019,.031,soot)
      limb(box,x+4.43,v,z,0,[.095,side*.162,2.071],[.451,side*.126,1.65],.028,leather,5)
      box.mesh('pebble',x+4.81,v+side*.132,z+1.765,.055,.025,.056,bronze,0,0,3)
      for(const u of [x+3.16,x+4.17]){
        const joint=u+(u>x+4?.075:-.135)
        limb(box,u,v,z,0,[0,side*.205,1.13],[joint-u,side*.21,.51],.148,tint,5)
        limb(box,u,v,z,0,[joint-u,side*.21,.51],[.01,side*.21,.086],.112,tint,5)
        box.mesh('capsule',joint,v+side*.21,z+.51,.174,.151,.192,tint)
        box.mesh('clayBoot',u+.031,v+side*.21,z+.074,.181,.149,.148,soot)
      }
    }
  }
}

function excavation(box,z){
  const chalk='#efe6ce'
  box(129,17,z+.01,52,22,.02,'#745e4f',0,0,9)
  for(let x=103;x<=155;x+=4)box(x,17,z+.049,.049,22,.02,chalk)
  for(let y=6;y<=28;y+=4)box(129,y,z+.05,52,.048,.022,chalk)
  for(let i=0;i<38;i++){
    const x=104+(i*13.32)%50,y=7+i*7.43%19,a=i*2.4
    box.shadow(x,y,z+.054,2.15,1.46)
    box.mesh('torsoArmor',x,y,z+.286,.435,.49,.86,clay[i%6],a,Math.PI/2,8)
    box.mesh('warriorHead',x+.63*Math.sin(a),y-.63*Math.cos(a),z+.21,.23,.24,.28,clay[i%6],a,1.5)
    for(let k=0;k<6;k++)box.mesh('shard',x+.64*Math.sin(k),y+.75*Math.cos(k),z+.106,.33,.28,.15,clay[k],a+k)
    if(i%6===0)box.mesh('shard',x,y,z+.506,.179,.263,.06,clay[5],a)
  }
  for(let i=0;i<26;i++){
    box.mesh('bevelBox',106+i*1.79,8+(i%4)*4.6,z+.115,.84,.42,.178,'#332d29',i*.38,0,9)
  }
  box.round(128,9,z+.51,.96,.96,.82,wood,0,Math.PI/2,10)
  for(const side of [-1,1])box.round(128,9+side*.38,z+.51,1,1,.057,bronze,0,Math.PI/2,3)
  for(let j=0;j<12;j++)box(139.5+j*.15,7,z+.636,.15,.105,.14,j%2?chalk:soot)
  box(140.4,7,z+.31,.075,.08,.62,steel)
  box.sign(140.4,6.93,z+.98,2.12,'T23G4','Excavation grid',Math.PI)
  for(let j=0;j<5;j++){
    const w=38-j*2.8,d=59-j*3
    box.mesh('bevelBox',69,36,z+.44+j*.81,w,d,.88,j%2?'#bb9569':'#b18b5e',0,0,1)
  }
  // Glazed field lab at the foot of the unexcavated mound.
  box(95,9,z+1.25,12,6,2.5,'#987755',0,0,1)
  box(95,9,z+2.6,12,6,.23,'#a4b7af')
  for(const x of [89,92,95,98,101])for(const y of [6,12])box(x,y,z+3.97,.092,.092,2.74,steel)
  for(const y of [6,12]){
    box.pane(95,y,z+3.97,12,2.68,0)
    box(95,y,z+5.32,12,.12,.12,steel)
  }
  for(const x of [89,101])box.pane(x,9,z+3.97,6,2.68,Math.PI/2)
  box.pane(95,9,z+5.34,12,6,0,4,0)
  for(const x of [90.5,93.5,96.5,99.5]){
    box.round(x,8,z+3.58,.48,.48,1.74,'#467996')
    box.round(x,8,z+4.49,.16,.16,.14,bronze)
    box(x,10,z+3.25,1.9,1.16,1.08,'#deded6')
    box.mesh('shard',x,10,z+3.81,.5,.45,.25,clay[2])
  }
  box.sign(95,5.9,z+4.84,3.12,'充氮保湿保护舱','Nitrogen conservation',Math.PI)
}

function restoration(box,z){
  const stations=[[22,36],[22,25],[22,47],[33,15],[34,26],[35,37],[36,47],[37,58]]
  stations.forEach(([x,y],i)=>{
    const w=2.75+i%3*.19,top=z+1.1
    const mat=i%3===1?'#768c8f':'#627d7a'
    box.mesh('softBox',x,y,z+.011,5.42,4.25,.022,mat,0,0,11)
    for(const side of [-1,1])box(x,y+side*1.91,z+.024,4.48,.057,.006,'#d6b77a')
    box.shadow(x,y,z+.024,4.2,3)
    // Keep cases beside the benches, clear of the shelving at the first station.
    const u=x-1.9,v=y+1.05
    box.shadow(u,v,z+.024,1.96,1.63)
    if(i%2===0){
      for(let k=0;k<(i===2?2:1);k++){
        const base=z+.022+k*.563
        box.mesh('softBox',u,v,base+.27,1.03,.804,.54,'#b47744',0,0,10)
        box.mesh('bevelBox',u,v,base+.513,1.064,.833,.1,'#dea561',0,0,10)
        for(const side of [-1,1]){
          box(u+side*.319,v,base+.29,.065,.844,.559,'#71513a')
          box(u+side*.517,v,base+.307,.022,.291,.076,soot)
        }
        for(const side of [-1,1]){
          box(u,v+side*.409,base+.267,.32,.023,.172,'#eadfc7')
          for(let j=0;j<3;j++)box(u-.026*j,v+side*.422,base+.303-j*.037,.235-j*.052,.006,.014,soot)
          box(u+side*.52,v,base+.21,.01,.77,.013,wood)
        }
      }
    }else{
      for(const du of [-.36,.36])for(const dv of [-.31,.31]){
        box.round(u+du,v+dv,z+.122,.198,.198,.062,steel,Math.PI/2,Math.PI/2)
        box.round(u+du,v+dv,z+.618,.044,.044,1.03,'#c5a06a')
      }
      for(const h of [.258,.642,1.02])
        box.mesh('softBox',u,v,z+h,.93,.798,.111,enamel,0,0,3)
      for(let j=0;j<3;j++){
        box.round(u-.234+j*.227,v+.185,z+1.214,.146,.146,.292,['#f0dbc3','#b6683a','#77adb9'][j])
        box.round(u-.234+j*.227,v+.185,z+1.378,.082,.082,.054,steel)
      }
      box.mesh('shard',u,v-.134,z+1.127,.438,.276,.211,clay[i%6])
    }
    box.mesh('softBox',x,y,top-.06,w,1.55,.12,i===7?'#8cbbba':'#dfbe8d',0,0,i===7?3:10)
    box.mesh('softBox',x,y,top-.157,w-.19,1.46,.13,enamel,0,0,0)
    box.mesh('softBox',x,y,top+.004,w-.36,1.21,.009,'#63918b',0,0,11)
    box.mesh('softBox',x,y+.52,top+1.052,w+.14,.256,.11,enamel,0,0,0)
    for(const side of [-1,1]){
      box(x+side*(w/2-.16),y,top-.58,.085,1.26,1.04,steel)
      box(x+side*(w/2-.16),y+.52,top+.49,.05,.05,1.01,steel)
    }
    box(x,y+.52,top+1,w,.16,.093,lamp)
    box(x-.72,y-.39,top+.049,.97,.52,.092,'#b4afa0')
    box(x+.66,y+.61,top+.32,1.14,.045,.61,'#efe6cf',0,-.24)
    // Drafting lines on the sloped inventory card, facing the work surface.
    for(let j=0;j<6;j++){
      const dz=.185-.071*j
      box(x+.57,y+.58+dz*Math.sin(.24),top+.32+dz*Math.cos(.24),j%3===0?.81:.61,.008,.014,steel,0,-.24)
    }
    for(let k=0;k<6;k++){
      const h=.28+(k%3)*.11
      box.profile('shard',x-.8+k*.32,y+.15,top+.031,.294,.39,h,clay[(i+k)%6],.4*k,0,5)
      box(x-.8+k*.32,y-.145,top+.011,.19,.099,.018,'#fff4dc')
      for(let j=0;j<=k%3;j++)box(x-.84+k*.32+.028*j,y-.145,top+.022,.012,.064,.006,soot)
    }
    if(i%3===1)box.mesh('warriorHead',x+.42,y-.41,top+.19,.28,.26,.32,clay[i%6],i,.35)
    if(i%3===2)box.round(x+.54,y-.34,top+.18,.29,.29,.36,clay[3],0,0,5)
    if(i===7){
      box.pane(x,y,top+.79,w,1.45,0,4,0)
      box.pane(x,y+.72,top+.39,w,.79,0)
      box(x+.62,y-.41,top+.19,.71,.46,.36,'#94b7b5')
      box(x+.62,y-.65,top+.21,.43,.025,.16,'#68ffff',0,0,12)
    }
  })
  for(let i=0;i<24;i++){
    const x=26+i%3*1.73,y=13+Math.floor(i/3)*6.38
    box.shadow(x,y,z,1.72,1.37)
    box.mesh('bevelBox',x,y,z+.06,.72,.72,.12,wood,0,0,10)
    soldier(box,x,y,z+.12,Math.PI+i*.04,i,'repair')
  }
  box.sign(37,59,z+2.02,3,'彩绘保护','Pigment conservation',0)
  for(const x of [21,23])box(x,34.45,z+.97,.07,.07,1.94,steel)
  for(const h of [.66,1.23,1.9])box(22,34.45,z+h,2.1,.41,.055,wood)
  for(let i=0;i<7;i++)box(21.29+i*.23,34.45,z+1.48,.065,.07,.45,i%2?clay[1]:steel)
}

// Both generations have the same 230 × 62 m pit. Keep sculptures in one
// reference frame and translate the whole excavation, including glass and decals.
function translate(box,dx,dy){
  if(!dx&&!dy)return box
  const shift=fn=>(x,y,...args)=>fn(x+dx,y+dy,...args)
  const moved=shift(box)
  for(const key of ['round','shadow','pane','sign'])moved[key]=shift(box[key])
  for(const key of ['profile','mesh'])moved[key]=(shape,x,y,...args)=>box[key](shape,x+dx,y+dy,...args)
  return moved
}
function pitHall(base,config,groups,z){
  const [left,north,,south]=config.pit_rect,dx=left-13,dy=north-5
  const box=translate(base,dx,dy)
  for(const [i,[,top,X,bottom]] of config.partition_walls.entries()){
    const y=top-dy,Y=bottom-dy
    const start=i<4?155:101,end=Math.min(X-dx,232.85)
    // Each rammed-earth course tapers across the trench, not along its length.
    for(const side of [-1,1])box.shadow((start+end)/2,(y+Y)/2+side*.55,z,end-start,2.5)
    for(let u=start;u<end;u+=4){
      const w=Math.min(4,end-u)
      box.mesh('slopedRamp',u+w/2,(y+Y)/2,z+1.34,w,1.24,2.68,i%2?'#866d56':'#917960',0,0,1)
    }
    if(i<4){
      for(let j=0;j<3;j++)box(149,(y+Y)/2,z+.23+j*.45,12,1.17-j*.11,.45,
        ['#49352f','#816b57','#695648'][j],0,0,j===1?1:9)
    }
  }
  const ranks=config.warrior_ranks,teams=[193,199,205,211,null,null,null,null,null,186,215]
  let serial=0
  function rank(x,y,a,role,front=false){
    const index=serial++,tint=clay[index%6]
    box.shadow(x,y,z,1.25,1.39)
    if(front)box.mesh('bevelBox',x,y,z+.06,.72,.72,.12,soot)
    else box(x,y,z+.065,.74,.74,.13,soot,0,0,5)
    const u=Math.floor((x+dx)/12)*12+6,v=Math.floor((y+dy)/12)*12+6,key=u+','+v
    if(!groups.has(key)){
      const close=[],far=[]
      groups.set(key,{u,v,close,far,detail:translate(boxes(close),dx,dy),outline:translate(boxes(far),dx,dy)})
    }
    const {detail,outline}=groups.get(key)
    soldier(detail,x,y,z+(front?.12:.13),a,index,role)
    outline(x,y,z+.46,.29,.36,.68,soot,a,0,5)
    outline.mesh('tunicLow',x,y,z+1.15,.378,.535,.91,tint,a)
    outline.mesh('tunicLow',x,y,z+1.738,.215,.193,.299,tint,a)
    outline(x,y,z+1.895,.147,.145,.105,soot,a,0,5)
  }
  ranks.forEach((row,i)=>{
    const team=teams[i],y=row.y_m-dy
    if(team)chariot(box,team,y,z)
    // Redistribute the same soldiers into the exposed section. Leave six metres clear for each team.
    for(let j=0;j<row.count;j++){
      // Legacy ranks start beneath the restoration area. Fit their count
      // in the exposed bays, leaving the chariot lanes open.
      let x=row.x_m-dx<155?156+j*(team?69:75)/(row.count-1):row.x_m+j*row.spacing_m
      if(team&&x>=team-1.58)x+=6.9
      rank(x,y,row.yaw_deg*Math.PI/180,j%17===0?'officer':'infantry')
      if(i===0||i===ranks.length-1){
        const side=i===0?-1:1
        rank(x,y+side*1.28,side*Math.PI/2,'guard')
      }
    }
  })
  for(let i=0;i<4;i++)rank(158+i*16,25.82,0,'officer')
  // Leave the central display bay clear between the two wings of the transverse vanguard.
  for(let j=0;j<3;j++)for(let k=0;k<60;k++)
    rank(233.7+3.26*j,k<27?6.72+k*.835:38.84+(k-27)*.825,0,'archer',true)
  box(237,30,z+.09,1.28,.88,.18,wood,0,0,10)
  soldier(box,237,30,z+.18,0,3,'kneel')
  box(240,31,z+.12,1.06,1.06,.24,wood,0,0,10)
  soldier(box,240,31,z+.24,0,1,'general')
  chariot(box,236,36,z)
  box.round(241.45,63,z+.14,1.36,1.36,.28,'#746657',0,0,1)
  box.round(241.45,63,z+.285,.91,.91,.025,'#36332e')
  box(241.45,63,z+.35,.071,.071,.42,steel)
  box.sign(241.50,63,z+.93,1.85,'1974 · 发现井','Discovery well',-Math.PI/2)
  excavation(box,z)
  restoration(box,z)
  const mid=(north+south)/2
  base(left,mid,.53,.08,.08,1.06,steel)
  base.sign(left-.055,mid,1.33,2.04,'考古修复区','Restoration',Math.PI/2)
}
