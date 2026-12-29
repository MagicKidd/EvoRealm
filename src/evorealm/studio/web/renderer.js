import * as THREE from 'three'
import {HDRLoader} from 'three/addons/HDRLoader.js'
import {RoomEnvironment} from 'three/addons/RoomEnvironment.js'
import {meshKit} from './mesh_kit.js'

const root='/assets/pbr/'
const surfaces={
  1:['rammed_earth',3.8],2:['granite_walkway',1.2],5:['terracotta_clay'],7:['qin_brick',2.6],
  8:['terracotta_armor'],9:['excavation_silt',4],10:['aged_wood',2,true],
  15:['hall_wall',5,true]
}
// RGB means of the shipped albedos after sRGB decoding. The instance tint
// describes the desired diffuse colour, so preserve variation about each mean.
const means={
  1:[.5102,.3264,.1776],2:[.5308,.4928,.4322],5:[.2437,.2019,.1567],
  7:[.1945,.1828,.1619],8:[.2639,.1902,.1304],9:[.1461,.1014,.0682],
  10:[.1210,.0746,.0448],15:[.1491,.1126,.0753]
}
const balance=Object.fromEntries(Object.entries(means).map(([id,rgb])=>
  [id,new THREE.Color(...rgb.map(value=>1/value))]))
const ivory=new THREE.Color(0xf1eee7)
const rad=Math.PI/180

const enhanced=[1,2,5],pitSurfaces=new Set([1,3,5,7,8,9,10])

// Relative exposure and linear RGB at the dark and sunlit ends of the hall mask.
const lights={
  normal:{exposure:.96,env:.38,sky:.96,sun:2.51,tint:0xffe7c9,fog:0xffe3c6,
    shadow:[.43,.5,.76],window:[1.41,1.24,1.04],edges:[.08,.92]},
  bright:{exposure:1.16,env:.54,sky:1.3,sun:3.05,tint:0xffefd1,fog:0xffefd7,
    shadow:[.35,.42,.54],window:[1.94,1.72,1.43],edges:[.28,.79]},
  dim:{exposure:.79,env:.34,sky:.83,sun:1.24,tint:0xc4dbff,fog:0x96abcb,
    shadow:[.48,.56,.71],window:[.83,.92,1.08],edges:[.02,1.]}
}

// instanceMatrix is still in the venue's east/south frame, before model.scale.y.
// The first PNG row is north (flipY=false). The same field covers every LOD.
function lightHall(shader,id,mask,light){
  Object.assign(shader.uniforms,light)
  shader.uniforms.hallMask={value:mask}
  shader.vertexShader='varying vec2 hallUV; varying vec3 sitePos;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
    #include <begin_vertex>
    sitePos=(instanceMatrix*vec4(transformed,1.)).xyz;
    hallUV=sitePos.xy/vec2(261.,72.);`)
  shader.fragmentShader=`
    varying vec2 hallUV; varying vec3 sitePos;
    uniform sampler2D hallMask;
    uniform vec3 hallShadow, hallWindow;
    uniform vec2 hallEdges;
  `+shader.fragmentShader
    .replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      bool indoors=all(greaterThanEqual(hallUV,vec2(0.)))&&all(lessThanEqual(hallUV,vec2(1.)));
      vec3 field=indoors?texture2D(hallMask,hallUV).rgb:vec3(0.);
      ${id===2?'if(indoors) roughnessFactor=max(.35,roughnessFactor-.07-.18*field.b);':''}`)
    .replace('#include <opaque_fragment>',`
      if(indoors){
        ${id===1?`
          // World-space courses continue across the four-metre mesh joints.
          float u=sitePos.x+sitePos.y*.77;
          float strata=sitePos.z*2.55+.105*sin(u*.81+sitePos.z*2.)+.047*sin(u*2.31+sitePos.z);
          float wave=sin(strata*6.283);
          float fade=1.-smoothstep(.16,.55,fwidth(strata));
          float bands=.059*sin(strata*2.1+.5*cos(u*.63))+fade*(.089*smoothstep(-.3,.25,wave)-.044
            -.055*smoothstep(.74,1.,cos(strata*6.283)));
          outgoingLight*=vec3(.93,.904,.85)+bands*vec3(.89,1.,1.04);
          float tide=-4.53+.086*sin(u*2.4)+.057*sin(u*5.2)+.16*(diffuseColor.r-.2);
          outgoingLight*=mix(vec3(.52,.5,.46),vec3(1.),smoothstep(tide-.31,tide+.42,sitePos.z));
          outgoingLight*=1.+.19*smoothstep(-2.69,-2.32,sitePos.z);`:''}
        ${id===2?`
          vec2 courses=sitePos.xy/1.6;
          vec2 pixel=fwidth(courses);
          vec2 tile=abs(fract(courses)-.5);
          float seam=max(tile.x,tile.y);
          float fade=1.-smoothstep(.024,.125,max(pixel.x,pixel.y));
          float tone=fract(dot(floor(courses),vec2(.38197,.61879)))-.5;
          outgoingLight*=1.+fade*(.088*tone+.09*smoothstep(.473,.486,seam)-.38*smoothstep(.486,.5,seam));
          outgoingLight*=1.+tone*fade*vec3(.032,.0,-.038);
          float edge=min(sitePos.y,72.-sitePos.y);
          outgoingLight*=mix(vec3(.45,.47,.58),vec3(1.),smoothstep(0.,1.27,edge));`:''}
        float daylight=smoothstep(hallEdges.x,hallEdges.y,field.r);
        vec3 ambient=mix(hallShadow,hallWindow,daylight);
        ${id!==2?'ambient=mix(vec3(dot(ambient,vec3(.213,.715,.072))),ambient,.38);':''}
        outgoingLight*=ambient*(1.-${id===7||id===9?'.29':'.09'}*field.g);
      }
      #include <opaque_fragment>`)
}

// Paint on the head itself so expressions follow the face in profile and in the mask.
function portraitMap(){
  const canvas=document.createElement('canvas')
  canvas.width=1024;canvas.height=512
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#fff';ctx.fillRect(0,0,1024,512)
  const oval=(x,y,w,h,paint)=>{
    ctx.beginPath();ctx.ellipse(x,y,w,h,0,0,Math.PI*2)
    ctx.fillStyle=paint;ctx.fill()
  }
  function arc(x,y,dx,dy,width,color){
    ctx.beginPath();ctx.moveTo(x-dx,y);ctx.quadraticCurveTo(x,y+dy,x+dx,y)
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineCap='round';ctx.stroke()
  }
  for(const side of [-1,1]){
    const x=512+side*69
    const blush=ctx.createRadialGradient(x+side*32,341,0,x+side*32,341,49)
    blush.addColorStop(0,'#ff8495');blush.addColorStop(1,'#ffffff')
    oval(x+side*32,341,48,33,blush)
    arc(x,223,21,-16,8,'#6c4848')
    oval(x,287,23,41,'#fff')
    oval(x,285,19,39,'#302138')
    oval(x,302,14,16,'#865054')
    oval(x,283,15,26,'#261e34')
    oval(x-6,268,7,10,'white')
    oval(x+7,302,3,4,'white')
  }
  arc(512,358,19,20,5,'#aa575a')
  const map=new THREE.CanvasTexture(canvas)
  map.colorSpace=THREE.SRGBColorSpace
  return map
}

// Periodic yarn loops or hammered metal. Bake once in linear space and let
// mip filtering merge the relief into the base finish at corridor distances.
function reliefMaps(fabric,anisotropy){
  const n=256,height=new Float32Array(n*n)
  const surface=new Uint8Array(n*n*4),normals=new Uint8Array(n*n*4)
  let seed=731
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=x*Math.PI/8,v=y*Math.PI/8
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    const fleck=seed/4294967296-.5
    const stitch=Math.cos(v+1.8*Math.abs(Math.sin(.5*u)))
    height[y*n+x]=fabric
      ?.4*Math.cos(u)+.34*stitch+.16*Math.cos(2*u+stitch)+.18*fleck
      :.32*Math.sin(u+.9*Math.cos(v))+.29*Math.cos(v*1.5+Math.sin(u))+.19*Math.sin(5*v)+.35*fleck
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=y*n+x,h=height[i],s=4*i
    const dx=height[y*n+(x+1)%n]-height[y*n+(x+n-1)%n]
    const dy=height[((y+1)%n)*n+x]-height[((y+n-1)%n)*n+x]
    surface[s]=surface[s+2]=Math.round(207+36*h)
    surface[s+1]=Math.round((fabric?219:171)-28*h)
    normals[s]=Math.round(128-dx*24)
    normals[s+1]=Math.round(128-dy*24)
    normals[s+2]=surface[s+3]=normals[s+3]=255
  }
  function repeat(bytes){
    const t=new THREE.DataTexture(bytes,n,n)
    t.wrapS=t.wrapT=THREE.RepeatWrapping
    t.generateMipmaps=true;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter
    t.anisotropy=Math.min(4,anisotropy);t.needsUpdate=true
    return t
  }
  const map=repeat(surface)
  return {map,roughnessMap:map,normalMap:repeat(normals)}
}

// Single-channel relief mask. Each raised plate has its own UV island.
function plateMap(){
  const c=document.createElement('canvas')
  c.width=c.height=128
  const ctx=c.getContext('2d')
  ctx.fillStyle='#575757';ctx.fillRect(0,0,128,128)
  const shade=ctx.createLinearGradient(0,0,0,128)
  shade.addColorStop(0,'#747474');shade.addColorStop(.24,'#c9c9c9');shade.addColorStop(1,'#dfdfdf')
  ctx.fillStyle=shade;ctx.beginPath();ctx.roundRect(4,3,120,121,9);ctx.fill()
  ctx.lineWidth=3;ctx.strokeStyle='#ededed';ctx.stroke()
  for(const x of [28,100]){
    for(const y of [25,47]){
      ctx.fillStyle='#4d4d4d';ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.fill()
    }
    ctx.fillStyle='#929292';ctx.fillRect(x-5,24,10,24)
    ctx.fillStyle='#efefef';ctx.fillRect(x-3,24,4,24)
  }
  const map=new THREE.CanvasTexture(c)
  map.wrapS=map.wrapT=THREE.RepeatWrapping
  return map
}

// The gallery and excavation share a sun and fog, but only the gallery gets
// painted fill and rim light. Keep the local maps at native LOD.
function excavationFinish(shader,id,plates){
  if(id===8){
    // The armor tile contains 16 columns by 12 rows, not one giant plate.
    shader.uniforms.plates={value:plates}
    shader.fragmentShader='uniform sampler2D plates;\n'+shader.fragmentShader
    shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`
      #include <uv_vertex>
      vMapUv=(uv+vec2(.5,0.))/vec2(16.,12.);
      vNormalMapUv=vRoughnessMapUv=vMapUv;`)
  }
  if(id!==3){
    const mean=enhanced.includes(id)?'albedoMean':'vec3('+means[id].join(',')+')'
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      vec3 sampleColor=texture2D(map,vMapUv).rgb;
      vec3 relative=sampleColor/${mean};
      float relief=dot(relative,vec3(.213,.715,.072));
      diffuseColor.rgb*=${mean}*mix(vec3(relief),relative,${id===10?'.68':'.36'});
      ${id===8?'diffuseColor.rgb*=.44+.73*texture2D(plates,vMapUv*vec2(16.,12.)-vec2(.5,0.)).r;':''}`)
  }
  if(id===7||id===9||id===1)shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
    float lum=dot(outgoingLight,vec3(.213,.715,.072));
    outgoingLight=mix(vec3(lum),outgoingLight,${id===7?'.42':'.71'});
    #include <opaque_fragment>`)
}

function paint(shader,id,visitor,truss){
  if(surfaces[id]){
    const mean=enhanced.includes(id)?'albedoMean':'vec3('+means[id].join(',')+')'
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      vec3 basePaint=texture2D(map,vMapUv,${id===15?'.85':'.52'}).rgb;
      float grain=clamp(dot(basePaint/${mean},vec3(.213,.715,.072)),.52,1.48);
      diffuseColor.rgb*=${mean}*mix(1.,grain,${id===15?'.35':'.48'});
      ${id===10?`
        vec2 grainUV=vMapUv*vec2(1.,11.);
        float aa=1.-smoothstep(.16,.52,fwidth(grainUV.y));
        float seam=abs(fract(grainUV.y)-.5);
        float curl=sin(6.28*grainUV.x+grainUV.y)+.24*sin(18.*grainUV.x);
        diffuseColor.rgb*=1.-aa*(.24*smoothstep(.458,.5,seam)
           +.07*sin(grainUV.y*17.+curl*1.4)*(1.-smoothstep(.04,.18,fwidth(grainUV.y))));`:''}`)
      .replace('#include <normal_fragment_maps>',`
        vec3 smoothN=normal;
        #include <normal_fragment_maps>
        normal=normalize(mix(smoothN,normal,${id===15?'.23':'.31'}));`)
  }
  shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
    float wrap=clamp(.5+.5*dot(normal,directionalLights[0].direction),0.,1.);
    float rim=1.-max(0.,dot(normal,normalize(vViewPosition)));
    outgoingLight*=mix(vec3(.71,.79,1.2),vec3(1.09,1.,.93),wrap);
    outgoingLight+=diffuseColor.rgb*vec3(.072,.093,.175)*(.65+.35*wrap);
    outgoingLight+=rim*rim*rim*vec3(1.,.67,.32)*(.26+.74*wrap)*${visitor?'.61':'.12'};
    ${truss?'outgoingLight+=vec3(.12,.15,.20);':''}
    #include <opaque_fragment>`)
}

// Also applied when the optional hall pack is unavailable. A narrow range
// of warm greys retains sculpted relief across the three exposure profiles.
function weatheredFinish(shader,id){
  const ceramic=id===5||id===8
  shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
    float value=dot(outgoingLight,vec3(.213,.715,.072));
    ${ceramic?`
      float dust=clamp(.5+.5*dot(transformNormalByInverseViewMatrix(normal,viewMatrix),vec3(0.,0.,1.)),0.,1.);
      float tone=(value+.023*dust)/(1.+value*.54);
      outgoingLight=tone*vec3(1.065,1.,.92)+.15*(outgoingLight-vec3(value));`:`
      outgoingLight=mix(vec3(value)*vec3(1.085,1.,.89),outgoingLight,${id===3?'.51':'.38'});`}
    #include <opaque_fragment>`)
}

function atlas(labels,anisotropy){
  const sheet=document.createElement('canvas')
  sheet.width=2048;sheet.height=1024
  const rows=Math.max(8,Math.ceil(labels.length/4)),w=512,h=sheet.height/rows
  const ctx=sheet.getContext('2d')
  ctx.textAlign='center';ctx.textBaseline='middle'
  labels.forEach(([title,en],i)=>{
    const x=i%4*w,y=Math.floor(i/4)*h
    const lacquer=ctx.createLinearGradient(x,y,x+w,y+h)
    lacquer.addColorStop(0,'#15445b');lacquer.addColorStop(1,'#20777a')
    ctx.fillStyle=lacquer;ctx.fillRect(x,y,w,h)
    ctx.strokeStyle='#f6c475';ctx.lineWidth=3
    ctx.beginPath();ctx.roundRect(x+11,y+8,w-22,h-16,15);ctx.stroke()
    ctx.fillStyle='#ffcb76'
    for(const u of [x+29,x+w-29]){
      ctx.save();ctx.translate(u,y+h/2);ctx.rotate(Math.PI/4);ctx.fillRect(-7,-7,14,14);ctx.restore()
    }
    // The upper part of this plaque sits above the initial field of view.
    const entrance=en==='Pit 1 · Main Entrance'
    ctx.font='bold '+h*(entrance?.26:.41)+'px sans-serif';ctx.fillStyle='#fff9e8'
    ctx.fillText(title,x+(entrance?266:256),y+h*(entrance?.555:.365),entrance?304:422)
    ctx.font='600 '+h*(entrance?.158:.21)+'px sans-serif';ctx.fillStyle='#ffdfa3'
    ctx.fillText(en,x+256,y+h*(entrance?.81:.78),422)
  })
  const map=new THREE.CanvasTexture(sheet)
  map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=anisotropy
  return {map,rows}
}

// The frame and the mask share a depth buffer. Transparent overlays blend only RGB.
function overlay(material,add=false){
  Object.assign(material,{transparent:true,side:THREE.DoubleSide,forceSinglePass:true,depthWrite:false,
    blending:THREE.CustomBlending,blendSrc:THREE.SrcAlphaFactor,
    blendDst:add?THREE.OneFactor:THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha:THREE.ZeroFactor,blendDstAlpha:THREE.OneFactor})
  return material
}

function softMap(shaft){
  const c=document.createElement('canvas')
  c.width=c.height=128
  const ctx=c.getContext('2d'),g=ctx.createRadialGradient(64,64,0,64,64,64)
  g.addColorStop(0,'white');g.addColorStop(1,'black')
  if(shaft){ctx.translate(0,-48);ctx.scale(1,1.7)}
  ctx.fillStyle=g;ctx.fillRect(0,0,128,128)
  return new THREE.CanvasTexture(c)
}

// Offscreen Three targets are linear. Apply the same ACES and sRGB transfer as
// the display after MSAA resolve, leaving the coverage byte unmodified.
function captureTarget(gpu,width,height){
  const type=gpu.extensions.has('EXT_color_buffer_float')?THREE.HalfFloatType:THREE.UnsignedByteType
  const scene=new THREE.WebGLRenderTarget(width,height,{samples:4,type})
  const bytes=new THREE.WebGLRenderTarget(width,height,{depthBuffer:false})
  const pixels=new Uint8Array(width*height*4)
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    toneMapped:false,
    uniforms:{source:{value:scene.texture},toneMappingExposure:{value:gpu.toneMappingExposure}},
    vertexShader:'varying vec2 coord;void main(){coord=vec2(uv.x,1.-uv.y);gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`
      uniform sampler2D source;
      varying vec2 coord;
      #include <tonemapping_pars_fragment>
      void main(){
        vec4 sampleColor=texture2D(source,coord);
        gl_FragColor=sRGBTransferOETF(vec4(ACESFilmicToneMapping(sampleColor.rgb),sampleColor.a));
      }`
  }))
  quad.frustumCulled=false
  const camera=new THREE.OrthographicCamera()
  return {scene,resolve(){
    // Targets survive light changes. Match the current display exposure on every shot.
    quad.material.uniforms.toneMappingExposure.value=gpu.toneMappingExposure
    gpu.setRenderTarget(bytes)
    gpu.render(quad,camera)
    gpu.readRenderTargetPixels(bytes,0,0,width,height,pixels)
    gpu.setRenderTarget(null)
    return new ImageData(new Uint8ClampedArray(pixels),width,height)
  },dispose(){
    scene.dispose();bytes.dispose();quad.geometry.dispose();quad.material.dispose()
  }}
}

function channels(data){
  const result={box:data}
  for(let i=0;i<data.round.length;i+=12){
    const name=data.round.shapes.get(i)||'cylinder'
    const batch=result[name]??=[]
    for(let j=i;j<i+12;j++)batch.push(data.round[j])
  }
  for(const [name,items] of Object.entries(data.meshes))
    result[name]=result[name]?.length?result[name].concat(items):items
  return result
}

function simplify(close){
  const {capsule=[],sleeve=[],clayFist=[],puttee=[],warriorHair=[],warriorHead=[],topknot=[],torsoArmor=[],tunicTorso=[],...rest}=close
  return {...rest,capsuleLow:capsule.concat(sleeve,clayFist,puttee,warriorHair,warriorHead,topknot),tunicLow:torsoArmor.concat(tunicTorso)}
}

export function renderer(canvas,invalidate=()=>{}){
  const context=canvas.getContext('webgl2',{antialias:true,alpha:false,premultipliedAlpha:false})
  if(!context)throw Error('浏览器未启用 WebGL2。请启用硬件加速后重新加载。')
  const gpu=new THREE.WebGLRenderer({canvas,context,antialias:true})
  gpu.toneMapping=THREE.ACESFilmicToneMapping;gpu.toneMappingExposure=1.05
  gpu.shadowMap.enabled=true
  // r187 removed PCFSoftShadowMap. PCF now filters a Vogel disk using shadow.radius.
  gpu.shadowMap.type=THREE.PCFShadowMap
  const world=new THREE.Scene(),camera=new THREE.PerspectiveCamera(58,1,.09,420)
  const model=new THREE.Group()
  // Venue coordinates are east, south, up. Reflect once for Three's right-handed camera.
  model.scale.y=-1
  world.add(model)
  world.background=new THREE.Color(0xdcdcd4)
  const dome=new THREE.Mesh(new THREE.SphereGeometry(385,32,16),new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,
    vertexShader:`
      varying float elevation;
      void main(){
        elevation=normalize(position).z;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying float elevation;
      void main(){
        vec3 sky=mix(vec3(.92,.86,.69),vec3(.21,.64,.99),smoothstep(-.08,.48,elevation));
        gl_FragColor=vec4(mix(vec3(.37,.71,.8),sky,smoothstep(-.98,-.06,elevation)),1.);
        #include <colorspace_fragment>
      }`
  }))
  world.add(dome)
  const sun=new THREE.DirectionalLight(0xfff6e8,2.3)
  sun.castShadow=true
  sun.shadow.mapSize.set(2048,2048)
  Object.assign(sun.shadow.camera,{left:-27.5,right:27.5,top:27.5,bottom:-27.5,near:1,far:100})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias=.027;sun.shadow.bias=-.0002;sun.shadow.radius=1.8
  const sky=new THREE.HemisphereLight(0xbccfff,0xbe8781,1.05)
  sky.position.set(0,0,1)
  world.add(sun,sun.target,sky)
  const spots=Array.from({length:2},()=>{
    const light=new THREE.SpotLight(0xffbb80,95,21,.72,.72)
    world.add(light,light.target)
    return light
  })
  const room=new RoomEnvironment()
  let pmrem=new THREE.PMREMGenerator(gpu)
  function releasePMREM(){
    pmrem?.dispose()
    pmrem=null
  }
  const manager=new THREE.LoadingManager()
  let failed=false
  manager.onError=()=>{failed=true}
  const baseReady=new Promise(resolve=>{manager.onLoad=()=>resolve(!failed)})
  async function whenReady(timeoutMs=3500){
    let timer
    const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),timeoutMs)})
    try{
      while(!disposed){
        const current=ready
        const ok=await Promise.race([current,deadline])
        if(current===ready)return !disposed&&ok
      }
      return false
    }finally{clearTimeout(timer)}
  }
  let environment=pmrem.fromScene(room),disposed=false
  world.environment=environment.texture
  world.environmentRotation.x=Math.PI/2
  room.dispose()
  new HDRLoader(manager).load(root+'museum_hall_1k.hdr',hdr=>{
    if(!disposed){
      const next=pmrem.fromEquirectangular(hdr)
      world.environment=next.texture
      environment.dispose();environment=next
      invalidate()
    }
    hdr.dispose()
    releasePMREM()
  },undefined,()=>{
    releasePMREM()
    console.warn('未加载博物馆 HDR，保留室内环境光')
  })

  const loader=new THREE.TextureLoader(manager),textures=[],materials=new Map(),meshes=new Map()
  const anisotropy=gpu.capabilities.getMaxAnisotropy()
  function texture(name,kind,id){
    const path=root+name+'_'+kind+'.jpg'
    const t=loader.load(path,()=>{if(!disposed)invalidate()},undefined,()=>console.warn('贴图加载失败',path))
    // TextureLoader replaces this neutral texel on load. A slow or missing map
    // must not zero the illumination or corrupt tangent-space normals.
    const fallback=document.createElement('canvas')
    fallback.width=fallback.height=1
    const ctx=fallback.getContext('2d')
    ctx.fillStyle=kind==='normal'?'#8080ff':kind==='albedo'?new THREE.Color(...means[id]).getStyle():'#fff'
    ctx.fillRect(0,0,1,1)
    t.image=fallback;t.needsUpdate=true
    t.wrapS=t.wrapT=THREE.RepeatWrapping
    t.anisotropy=Math.min(8,anisotropy)
    if(kind==='albedo')t.colorSpace=THREE.SRGBColorSpace
    textures.push(t)
    return t
  }
  const plates=plateMap()
  const maps={3:reliefMaps(false,anisotropy),11:reliefMaps(true,anisotropy)}
  textures.push(plates,maps[3].map,maps[3].normalMap,maps[11].map,maps[11].normalMap)
  for(const [id,[name,,ao]] of Object.entries(surfaces)){
    maps[id]={map:texture(name,'albedo',id),normalMap:texture(name,'normal'),
      roughnessMap:texture(name,'roughness')}
    if(ao)maps[id].aoMap=texture(name,'ao')
  }
  let cancelLoad,requested,active=null,generation=0,ready=baseReady,shaderError
  const lightUniforms={hallShadow:{value:new THREE.Vector3()},hallWindow:{value:new THREE.Vector3()},
    hallEdges:{value:new THREE.Vector2()}}
  let lightMode='normal'
  function applyLighting(){
    const profile=active?lights[lightMode]:null
    canvas.dataset.light=profile?lightMode:'legacy'
    gpu.toneMappingExposure=profile?.exposure??1.05
    world.environmentIntensity=profile?.env??(pit?.58:.72)
    sun.intensity=profile?.sun??(pit?2.25:0)
    sun.color.setHex(profile?.tint??0xfff6e8)
    sky.intensity=profile?.sky??(pit?1.05:1.55)
    world.fog.color.setHex(profile?.fog??(pit?0xd6c3ac:0xe8dfd2))
    world.fog.density=profile ? .0041 : pit ? .0042 : .002
    materials.get(15)?.color.setScalar(profile ? .82 : 1)
    if(profile){
      lightUniforms.hallShadow.value.fromArray(profile.shadow)
      lightUniforms.hallWindow.value.fromArray(profile.window)
      lightUniforms.hallEdges.value.fromArray(profile.edges)
    }
    invalidate()
  }
  function bind(pack,reason=''){
    const changed=active!==pack
    active=pack
    if(changed)for(const m of materials.values()){
      if(!m.isMeshStandardMaterial||m.isMeshPhysicalMaterial)continue
      // Three keeps one uniforms object per material even across cached programs.
      // Release the old program bindings before switching back to a previous look.
      m.dispose()
      const id=m.userData.surface
      if(enhanced.includes(id))Object.assign(m,pack?.maps[id]??maps[id])
      m.needsUpdate=true
    }
    canvas.dataset.look=pack?'pit1_s25':'legacy'
    canvas.dataset.lookReason=reason
    if(reason)console.warn('一号坑材质回退到原版',reason)
    if(changed)applyLighting()
  }
  function setLook(version,lighting='normal',{retry=false,timeoutMs=5000}={}){
    const next=pit&&version==='pit1_s25'
    const mode=Object.hasOwn(lights,lighting)?lighting:'normal'
    const switched=lightMode!==mode
    lightMode=mode
    if(next===requested&&!(next&&retry&&!active)){
      if(active&&switched)applyLighting()
      return
    }
    requested=next
    const serial=++generation
    cancelLoad?.()
    const old=active
    bind(null)
    old?.dispose()
    ready=baseReady
    if(!next)return
    canvas.dataset.look='loading'
    const pack={maps:{},textures:[],dispose(){for(const t of this.textures)t.dispose()}}
    const extra=new THREE.TextureLoader()
    async function load(file,kind){
      const t=await extra.loadAsync(root+'s25/'+file).catch(()=>{throw Error(file+' 加载失败')})
      if(serial!==generation||disposed){t.dispose();throw Error('档位已切换')}
      pack.textures.push(t)
      const mask=!kind
      if(t.image.width!==(mask?2048:1024)||t.image.height!==(mask?512:1024))throw Error(file+' 尺寸不符')
      if(mask)t.flipY=false
      else{
        t.wrapS=t.wrapT=THREE.RepeatWrapping
        t.anisotropy=Math.min(8,anisotropy)
        if(kind==='albedo')t.colorSpace=THREE.SRGBColorSpace
      }
      return t
    }
    const jobs=enhanced.map(async id=>{
      const file=kind=>load(surfaces[id][0]+'_'+kind+'.jpg',kind)
      const [map,normalMap,roughnessMap]=await Promise.all([file('albedo'),file('normal'),file('roughness')])
      pack.maps[id]={map,normalMap,roughnessMap}
    })
    jobs.push(load('hall_mask.png').then(t=>{pack.mask=t}),fetch(root+'s25/materials.json',{cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error('materials.json '+r.status)
      const {means}=await r.json()
      for(const id of enhanced){
        const rgb=means?.[id]
        if(!Array.isArray(rgb)||rgb.length!==3||!rgb.every(v=>Number.isFinite(v)&&v>0&&v<=1))
          throw Error('材质均值无效 '+id)
      }
      pack.means=means
    }))
    let timer
    const timeout=new Promise((_,reject)=>{
      cancelLoad=()=>reject(Error('档位已切换'))
      timer=setTimeout(()=>reject(Error('材质加载超时')),timeoutMs)
    })
    const loaded=Promise.race([Promise.all(jobs),timeout]).then(()=>{
      if(serial!==generation||disposed)return pack.dispose()
      bind(pack)
    }).catch(error=>{
      pack.dispose()
      if(serial!==generation||disposed)return
      generation++
      bind(null,error.message||'贴图加载失败')
    }).finally(()=>clearTimeout(timer))
    ready=Promise.all([baseReady,loaded]).then(([ok])=>ok)
  }
  gpu.debug.onShaderError=(gl,program,vertex,fragment)=>{
    const reason=gl.getProgramInfoLog(program)||gl.getShaderInfoLog(vertex)||gl.getShaderInfoLog(fragment)||'shader error'
    if(active)shaderError=reason
    else console.error(reason)
  }
  for(const [shape,data] of Object.entries(meshKit())){
    // Reuse vertices across adjacent triangles, keeping UV seams and hard normals.
    const vertices=[],indices=[],lookup=new Map()
    for(let i=0;i<data.length;i+=6){
      const vertex=[...data.subarray(i,i+6),data.uv[i/3],data.uv[i/3+1]]
      const key=vertex.join(',')
      if(!lookup.has(key)){
        lookup.set(key,vertices.length/8)
        vertices.push(...vertex)
      }
      indices.push(lookup.get(key))
    }
    const g=new THREE.BufferGeometry(),buf=new THREE.InterleavedBuffer(new Float32Array(vertices),8)
    g.setIndex(indices)
    g.setAttribute('position',new THREE.InterleavedBufferAttribute(buf,3,0))
    g.setAttribute('normal',new THREE.InterleavedBufferAttribute(buf,3,3))
    g.setAttribute('uv',new THREE.InterleavedBufferAttribute(buf,2,6))
    meshes.set(shape,g)
  }
  for(const [id,opacity] of [[6,.64],[13,.107]]){
    const alphaMap=softMap(id===13)
    textures.push(alphaMap)
    materials.set(id,overlay(new THREE.MeshBasicMaterial({alphaMap,opacity,color:id===6?0x342845:0xffe2ad}),id===13))
  }
  materials.set(4,overlay(new THREE.MeshPhysicalMaterial({opacity:.14,roughness:.08,
    clearcoat:1,clearcoatRoughness:.09,envMapIntensity:1.8})))
  const faceMap=portraitMap()
  textures.push(faceMap)
  let signs
  function material(id,visitor,truss,excavated){
    const key=excavated?'pit'+id:truss?'truss':visitor?'visitor'+id:id
    if(materials.has(key))return materials.get(key)
    const m=id>=32?new THREE.MeshBasicMaterial({map:signs.map,side:THREE.DoubleSide}):
      id===17?new THREE.MeshBasicMaterial({toneMapped:false}):
      id===12?new THREE.MeshBasicMaterial({color:new THREE.Color(1.2,1.38,1.53)}):
      new THREE.MeshStandardMaterial({...(active?.maps[id]??maps[id]),metalness:id===3?.29:0,roughness:id===3?.81:maps[id]?1:.78})
    if(truss){m.map=m.normalMap=m.roughnessMap=null;m.roughness=.47}
    m.userData.surface=id
    if(id===3)m.normalScale.setScalar(excavated?.86:.31)
    if(id===11)m.normalScale.setScalar(.65)
    if(id===16)m.map=faceMap
    if(id===17){
      m.onBeforeCompile=shader=>{
        shader.vertexShader='varying float skyHeight;\n'+shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\n skyHeight=position.z+.5;')
        shader.fragmentShader='varying float skyHeight;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
          #include <color_fragment>
          diffuseColor.rgb=mix(vec3(1.,.88,.64),diffuseColor.rgb*vec3(.54,.84,1.),skyHeight);`)
      }
    }
    if(id>=32){
      // A freestanding panel can be read from either side. Reflect inside its atlas cell.
      m.onBeforeCompile=shader=>{
        shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
          vec2 labelUV=vMapUv;
          if(!gl_FrontFacing)labelUV.x=(floor(labelUV.x*4.)+.5)*.5-labelUV.x;
          diffuseColor*=texture2D(map,labelUV);`)
      }
    }
    if(truss){
      // Scene.environment overrides material.envMapIntensity in Three r187.
      m.onBeforeCompile=shader=>{
        if(active)shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_end>',`
          #include <lights_fragment_end>
          reflectedLight.indirectDiffuse*=.42;
          reflectedLight.indirectSpecular*=.26;`)
      }
    }
    // Opaque queue, no alpha blend. NoBlending also keeps Three from forcing alpha to one.
    if(visitor){m.blending=THREE.NoBlending;m.opacity=.25}
    const metres=id===3?.42:id===11?.24:surfaces[id]?.[1]
    if(maps[id]&&!truss){
      // Project planar surfaces in metres before the instance's rotation.
      m.onBeforeCompile=shader=>{
        if(id===3||id===11){
          // The generated red channel is linear intensity, green is roughness.
          shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',
            'diffuseColor.rgb*=1.+(texture2D(map,vMapUv).r-.81176)*'+(id===3?'.36':'1.')+';')
        }
        if(active&&(excavated||id===2))lightHall(shader,id,active.mask,lightUniforms)
        if(enhanced.includes(id)){
          const mean=(active?.means??means)[id]
          shader.uniforms.albedoMean={value:new THREE.Vector3(...mean)}
          shader.fragmentShader='uniform vec3 albedoMean;\n'+shader.fragmentShader
          // Preserve instance tints and a fraction of the photographed chroma.
          const tint=active&&id!==5?'mix(vec3(1.),albedoMean/dot(albedoMean,vec3(.2126,.7152,.0722)),.40)':'vec3(1.)'
          shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',
            '#include <map_fragment>\n diffuseColor.rgb *= '+tint+'/albedoMean;')
        }
        shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',
          '#include <color_fragment>\n diffuseColor.rgb = min(diffuseColor.rgb,vec3(0.95));')
        if(!metres)return
        const uv=THREE.ShaderChunk.uv_vertex.replace(/vec3\( \w+_UV, 1 \)/g,'vec3(tile,1.)')
        shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`
          vec3 sz=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
          vec3 pos=position*sz${id===1?'+instanceMatrix[3].xyz':''};
          vec3 axis=abs(normal);
          vec2 tile=${id===11&&visitor?'uv*vec2(1.55*(sz.x+sz.y),sz.z)':'(axis.z>.7?pos.xy:axis.x>.7?pos.yz:pos.xz)'}/${metres.toFixed(2)};
          ${uv}`)
      }
    }
    if(m.isMeshStandardMaterial){
      const base=m.onBeforeCompile
      m.customProgramCacheKey=()=>key+(active?':paint':':base')
      m.onBeforeCompile=shader=>{
        base(shader)
        if(active&&excavated)excavationFinish(shader,id,plates)
        else if(active)paint(shader,id,visitor,truss)
        if(!visitor&&!truss&&[3,5,8,10].includes(id))weatheredFinish(shader,id)
      }
    }
    materials.set(key,m)
    return m
  }
  const tr=new THREE.Object3D(),color=new THREE.Color()
  function batches(parent,visitor=false){
    const streams=new Map(),bounds=new THREE.Sphere()
    // A component fits within 0.5 m. Leave room for shadows cast into the frame.
    bounds.radius=2.25
    function clear(){
      for(const {mesh} of streams.values())if(mesh){parent.remove(mesh);mesh.dispose()}
      streams.clear()
    }
    function update(chunks){
      for(const item of streams.values())item.refs.length=0
      for(const chunk of chunks)for(const [shape,data] of Object.entries(chunk)){
        for(let i=0;i<data.length;i+=12){
          if(visitor&&shape!=='box'){
            bounds.center.set(data[i],-data[i+1],data[i+2])
            if(!frustum.intersectsSphere(bounds))continue
          }
          const id=data[i+7]>1?12:data[i+11]
          // Split shared wood, metal and clay at the gallery floor, once per instance.
          const excavated=pit&&!visitor&&data[i+2]<0&&pitSurfaces.has(id)
          const key=shape+':'+id+(excavated?':pit':'')
          let item=streams.get(key)
          if(!item){item={shape,id,excavated,refs:[]};streams.set(key,item)}
          item.refs.push(data,i)
        }
      }
      for(const item of streams.values()){
        const {shape,id,refs}=item,count=refs.length/2
        let mesh=item.mesh
        if(!mesh||mesh.instanceMatrix.count<count){
          const capacity=Math.max(count,mesh?mesh.instanceMatrix.count*2:visitor?32:1)
          if(mesh){parent.remove(mesh);mesh.dispose()}
          const geometry=meshes.get(id>=32?'label'+id:shape)
          mesh=item.mesh=new THREE.InstancedMesh(geometry,material(id,visitor,parent===roof&&id===3,item.excavated),capacity)
          mesh.castShadow=parent!==roof&&id!==4&&id!==6&&id!==12&&id!==13&&id<32
          mesh.receiveShadow=id!==6&&id!==13
          parent.add(mesh)
        }
        mesh.visible=count>0;mesh.count=count
        for(let j=0;j<count;j++){
          const a=refs[2*j],i=refs[2*j+1]
          tr.position.fromArray(a,i);tr.scale.fromArray(a,i+3)
          tr.rotation.set(a[i+10],0,a[i+9],'ZXY')
          tr.updateMatrix();mesh.setMatrixAt(j,tr.matrix)
          color.fromArray(a,i+6).convertSRGBToLinear()
          if(id===15)color.lerp(ivory,.38)
          if(id===11)color.lerp(ivory,.008)
          if(balance[id]&&!enhanced.includes(id))color.multiply(balance[id])
          mesh.setColorAt(j,color)
        }
        if(count){
          mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true
          if(visitor)mesh.frustumCulled=false
          else mesh.computeBoundingSphere()
        }
      }
    }
    return {update,clear}
  }
  const roof=new THREE.Group()
  model.add(roof)
  const hall=batches(model),cover=batches(roof),army=batches(model),people=batches(model,true),feet=batches(model)
  const targets=new Map(),frustum=new THREE.Frustum(),matrix=new THREE.Matrix4()
  const direction=new THREE.Vector3(-.38,.65,.93).normalize()
  const right=new THREE.Vector3().crossVectors(sun.shadow.camera.up,direction).normalize()
  const up=new THREE.Vector3().crossVectors(direction,right)
  const step=55/2048
  let cells=[],cases=[],pit=false,upgradeAfter=0,previous=0,slow=0,fast=0,radius=46,lastFrame
  function clear(){
    for(const group of [hall,cover,army,people,feet])group.clear()
    if(signs)signs.map.dispose()
    for(const [key,g] of meshes)if(key.startsWith('label')){g.dispose();meshes.delete(key)}
    for(const [id,m] of materials)if(id>=32){m.dispose();materials.delete(id)}
  }
  function build({building,roof:ceiling,groups,outdoors,displays=[]}){
    clear()
    setLook('legacy')
    pit=groups.length>0
    world.background.setHex(outdoors?0xcfe0ee:0xdcdcd4)
    world.fog=new THREE.FogExp2()
    sun.castShadow=pit
    applyLighting()
    cases=displays
    signs=atlas(building.labels,anisotropy)
    building.labels.forEach((_,i)=>{
      const g=meshes.get('quad').clone(),uv=g.attributes.uv
      for(let j=0;j<uv.count;j++){
        const x=g.attributes.position.getX(j),y=g.attributes.position.getY(j)
        uv.setXY(j,(i%4+.5+x*.98)/4,1-(Math.floor(i/4)+.5+y*.96)/signs.rows)
      }
      meshes.set('label'+(32+i),g)
    })
    hall.update([{...channels(building),quad:[...(building.meshes.quad||[]),...building.glass,...building.shadows]}])
    cover.update([channels(ceiling)])
    cells=groups.map(({u,v,close,far})=>{
      const detail=channels(close)
      return {sphere:new THREE.Sphere(new THREE.Vector3(u,-v,-4),10),detail,mid:simplify(detail),far:channels(far)}
    })
    upgradeAfter=previous=slow=fast=0;radius=46
  }
  function render(p,visitors,fov,offscreen=false){
    const now=performance.now(),dt=now-previous
    const square=offscreen==='720×720',ratio=Math.min(1.6,devicePixelRatio)
    const w=offscreen?square?720:480:Math.max(1,Math.round(canvas.clientWidth*ratio))
    const h=offscreen?square?720:270:Math.max(1,Math.round(canvas.clientHeight*ratio))
    if(offscreen){
      if(!targets.has(w))targets.set(w,captureTarget(gpu,w,h))
      lastFrame=targets.get(w)
    }else{
      if(canvas.width!==w||canvas.height!==h)gpu.setSize(w,h,false)
      slow=previous&&dt>20&&dt<200?slow+1:0
      fast=previous&&dt<18.5?fast+1:0
      if(slow>=15){
        radius=30
        upgradeAfter=now+4000
      }
      if(fast>=90&&now>=upgradeAfter)radius=46
      previous=now
    }
    const a=p.yaw_deg*rad,b=p.pitch_deg*rad,z=p.z_m??1.65,x=p.x_m,y=p.y_m
    camera.position.set(x,-y,z)
    camera.rotation.set(Math.PI/2+b,0,-Math.PI/2-a,'ZXY')
    camera.aspect=w/h;camera.fov=fov;camera.updateProjectionMatrix();camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    dome.visible=!!active
    dome.position.copy(camera.position)
    roof.visible=!p.overhead
    const target=sun.target.position
    target.set(x,-y,pit?-2:0)
    for(const axis of [right,up]){
      const n=target.dot(axis)
      target.addScaledVector(axis,Math.round(n/step)*step-n)
    }
    sun.position.copy(target).addScaledVector(direction,52)
    const nearest=pit?null:[...cases].sort((a,b)=>Math.abs(x-a.x_m)-Math.abs(x-b.x_m))
    spots.forEach((light,i)=>{
      const item=nearest?.[i]
      if(active){
        light.intensity=0
      }else if(item){
        light.position.set(item.x_m+(i?1:-1),-item.y_m,3.7)
        light.target.position.set(item.x_m,-item.y_m,1.6)
        light.intensity=19
      }else{
        const u=Math.round((x-15)/18)*18+15,v=i?-68:-4
        light.position.set(u,v,4.5)
        light.target.position.set(u,v+(i?6:-6),-4)
        light.intensity=pit?95:0
      }
    })
    let changed=false
    for(const cell of cells){
      const dist=cell.sphere.center.distanceTo(camera.position)
      const level=!frustum.intersectsSphere(cell.sphere)?null:
        dist<(offscreen?20:radius===46?15:11)?cell.detail:dist<(offscreen?46:radius)?cell.mid:cell.far
      if(cell.level!==level){cell.level=level;changed=true}
    }
    if(changed)army.update(cells.map(c=>c.level).filter(Boolean))
    const crowd=channels(visitors)
    if(!offscreen&&radius===30&&crowd.capsule){
      crowd.capsuleLow=crowd.capsule
      delete crowd.capsule
    }
    people.update([crowd]);feet.update([{quad:visitors.shadows}])
    gpu.setRenderTarget(offscreen?lastFrame.scene:null)
    gpu.render(world,camera)
    if(shaderError){
      const bad=active
      bind(null,shaderError)
      shaderError=null
      bad.dispose()
      return render(p,visitors,fov,offscreen)
    }
    if(offscreen)return lastFrame.resolve()
  }
  function dispose(){
    disposed=true
    generation++
    cancelLoad?.()
    active?.dispose()
    clear()
    for(const t of targets.values())t.dispose()
    for(const g of meshes.values())g.dispose()
    for(const m of materials.values())m.dispose()
    for(const t of textures)t.dispose()
    dome.geometry.dispose();dome.material.dispose()
    environment.dispose();releasePMREM();sun.shadow.dispose();gpu.dispose()
  }
  return {build,render,setLook,whenReady,resolve:()=>lastFrame?.resolve(),dispose}
}
