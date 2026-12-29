# EvoRealm 双层画风 3D 地图最小范例代码集

以下代码片段均提炼自一号坑（`pit1`）终版实码（`src/evorealm/studio/web/{mesh_kit,scene_builder,renderer}.js`），新建二号坑、三号坑或其他展厅地图时可直接对照复用。

---

## 范例 1：双层画风材质分流（写实文物 `excavationFinish` vs 卡通环境 `paint`）

核心思路：同一个 `InstancedMesh` 批处理系统内，按实例位置/材质编号区分「地下遗址/展柜文物（`excavated`）」与「展厅外围/游客」，共享同一个太阳光、天空光、阴影图与空间雾，只在片元着色阶段分流。

```js
// src/evorealm/studio/web/renderer.js 核心分流逻辑
const pitSurfaces = new Set([1, 3, 5, 7, 8, 9, 10]) // 夯土、金属、陶土、秦砖、甲片、淤土、旧木

// 1. 按实例自动拆分批次：例如坑内 z < 0 的共享材质走写实分支，地上走廊走卡通分支
// （新展厅如无下沉坑，也可按专属文物材质 ID 或实例区域判断 excavated）
const excavated = pit && !visitor && data[i + 2] < 0 && pitSurfaces.has(id)
const key = shape + ':' + id + (excavated ? ':pit' : '')

// 2. 写实文物分支：原生 mipmap 清晰度、完整 normal/roughness、去掉卡通偏色和荧光描边
function excavationFinish(shader, id, plates) {
  if (id === 8) { // 札甲单片 UV 映射 + 压纹系带叠乘
    shader.uniforms.plates = { value: plates }
    shader.fragmentShader = 'uniform sampler2D plates;\n' + shader.fragmentShader
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vMapUv = (uv + vec2(.5, 0.)) / vec2(16., 12.);
      vNormalMapUv = vRoughnessMapUv = vMapUv;`)
  }
  if (id !== 3) {
    const mean = enhanced.includes(id) ? 'albedoMean' : 'vec3(' + means[id].join(',') + ')'
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      vec3 sampleColor = texture2D(map, vMapUv).rgb;
      vec3 relative = sampleColor / ${mean};
      float relief = dot(relative, vec3(.213, .715, .072));
      diffuseColor.rgb *= ${mean} * mix(vec3(relief), relative, ${id === 10 ? '.68' : '.36'});
      ${id === 8 ? 'diffuseColor.rgb *= .44 + .73 * texture2D(plates, vMapUv * vec2(16., 12.) - vec2(.5, 0.)).r;' : ''}`)
  }
}

// 3. 写实文物微风化防偏色（灰陶/旧木/氧化金属保持克制古朴，不发蓝发粉）
function weatheredFinish(shader, id) {
  const ceramic = id === 5 || id === 8
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
    float value = dot(outgoingLight, vec3(.213, .715, .072));
    ${ceramic ? `
      float dust = clamp(.5 + .5 * dot(transformNormalByInverseViewMatrix(normal, viewMatrix), vec3(0., 0., 1.)), 0., 1.);
      float tone = (value + .023 * dust) / (1. + value * .54);
      outgoingLight = tone * vec3(1.065, 1., .92) + .15 * (outgoingLight - vec3(value));` : `
      outgoingLight = mix(vec3(value) * vec3(1.085, 1., .89), outgoingLight, ${id === 3 ? '.51' : '.38'});`}
    #include <opaque_fragment>`)
}

// 4. 外围展厅与卡通游客分支：暖主光 + 柔冷蓝紫暗部 + 暖金 Fresnel 边缘轮廓光
function paint(shader, id, visitor, truss) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
    float wrap = clamp(.5 + .5 * dot(normal, directionalLights[0].direction), 0., 1.);
    float rim = 1. - max(0., dot(normal, normalize(vViewPosition)));
    outgoingLight *= mix(vec3(.71, .79, 1.2), vec3(1.09, 1., .93), wrap);
    outgoingLight += diffuseColor.rgb * vec3(.072, .093, .175) * (.65 + .35 * wrap);
    outgoingLight += rim * rim * rim * vec3(1., .67, .32) * (.26 + .74 * wrap) * ${visitor ? '.61' : '.12'};
    ${truss ? 'outgoingLight += vec3(.12, .15, .20);' : ''}
    #include <opaque_fragment>`)
}
```

---

## 范例 2：纯本地零 CDN 程序化纹理（针织织物 / 锤纹金属 / 卡通表情）

仅在初始化时烘焙，不下载外部图片，启用 mipmap 减少远景闪烁。启动耗时单独计量。

```js
// 256² 针织面料（fabric=true）或锤纹金属（fabric=false）线性高度场 -> map + roughnessMap + normalMap
function reliefMaps(fabric, anisotropy) {
  const n = 256, height = new Float32Array(n * n)
  const surface = new Uint8Array(n * n * 4), normals = new Uint8Array(n * n * 4)
  let seed = 731
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x * Math.PI / 8, v = y * Math.PI / 8
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    const fleck = seed / 4294967296 - .5
    const stitch = Math.cos(v + 1.8 * Math.abs(Math.sin(.5 * u)))
    height[y * n + x] = fabric
      ? .4 * Math.cos(u) + .34 * stitch + .16 * Math.cos(2 * u + stitch) + .18 * fleck
      : .32 * Math.sin(u + .9 * Math.cos(v)) + .29 * Math.cos(v * 1.5 + Math.sin(u)) + .19 * Math.sin(5 * v) + .35 * fleck
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, h = height[i], s = 4 * i
    const dx = height[y * n + (x + 1) % n] - height[y * n + (x + n - 1) % n]
    const dy = height[((y + 1) % n) * n + x] - height[((y + n - 1) % n) * n + x]
    surface[s] = surface[s + 2] = Math.round(207 + 36 * h)           // R/B: 明暗调制
    surface[s + 1] = Math.round((fabric ? 219 : 171) - 28 * h)      // G: 粗糙度通道
    normals[s] = Math.round(128 - dx * 24)
    normals[s + 1] = Math.round(128 - dy * 24)
    normals[s + 2] = surface[s + 3] = normals[s + 3] = 255
  }
  const repeat = bytes => {
    const t = new THREE.DataTexture(bytes, n, n)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.generateMipmaps = true
    t.magFilter = THREE.LinearFilter
    t.minFilter = THREE.LinearMipmapLinearFilter
    t.anisotropy = Math.min(4, anisotropy)
    t.needsUpdate = true
    return t
  }
  const map = repeat(surface)
  return { map, roughnessMap: map, normalMap: repeat(normals) }
}
```

---

## 范例 3：游客离屏遮挡率 Alpha 契约与双面正字导视牌

```js
// 【硬红线】游客材质：屏幕 alpha:false 保持不透明，离屏抓拍写出 alpha=0.25 供 virtual_camera.js:maskRatio() 统计
if (visitor) {
  m.blending = THREE.NoBlending
  m.opacity = 0.25
}

// 【防镜像倒字】因 model.scale.y = -1 镜像，双面悬空导视牌（id >= 32，4 列图集）必须对背面水平翻转 UV
if (id >= 32) {
  m.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      vec2 labelUV = vMapUv;
      if (!gl_FrontFacing) labelUV.x = (floor(labelUV.x * 4.) + .5) * .5 - labelUV.x;
      diffuseColor *= texture2D(map, labelUV);`)
  }
}
```

---

## 范例 4 · 新馆起步

可运行的通用模板见 [多厅场馆](../../../../src/evorealm/venues/asian_art_sf/venue.json)、[配套剧本](../../../../src/evorealm/venues/asian_art_sf/script.json) 和 [信标](../../../../src/evorealm/venues/asian_art_sf/beacons.json)。下面是一个虚构展厅的最小预览骨架，放在 `src/evorealm/venues/gallery_demo/venue.json`。接入导览前需要另外准备对应的 `script.json` 和信标。展柜中心在通道以北，站在 (10, 10) 朝 270° 观察。

```json
{
  "schema_version": "tour_sim.venue.v1",
  "venue_id": "gallery_demo", "name": "单厅示例",
  "deployment_id": "gallery-demo", "script_ref": "script.json",
  "bounds_m": {"width": 20, "depth": 20, "ceiling_h": 5},
  "walkable_corridors": [[1,7,19,13]],
  "zones": [{"id":"clay","name":"陶器厅","bounds":[0,0,20,20],"is_target_area":true,"subzone_node_id":"陶器厅"}],
  "scene_3d": {
    "archetype":"gallery_rooms", "floor_color":"#cfbda5",
    "rooms":[{"id":"clay","name":"陶器厅","bounds":[0,0,20,20]}],
    "partition_walls":[],
    "landmarks":[{"x_m":10,"y_m":4,"node_id":"陶器厅","label":"陶器展柜"}],
    "visual_anchors":[{"x_m":10,"y_m":4,"node_id":"陶器厅","label":"陶器展柜"}]
  }
}
```

## 范例 5 · Chrome 六机位检查

从仓库根目录运行 `evorealm studio --port 8781 --slot map`，在第二个终端执行下段 Python。沿用 Studio 的 import map，单独挂载检查画布，不占用交互页的 WebGL 上下文。机位专用于一号坑，换馆要换场馆、材质方案与机位。相机可进入坑内检查细节，游客可走范围仍以碰撞为准。

```python
from pathlib import Path
from playwright.sync_api import sync_playwright

base = "http://127.0.0.1:8781"
out = Path("logs/map-review")
out.mkdir(parents=True, exist_ok=True)
# x, y, 离地高度, 朝向, 俯仰, 密度, 可选俯视标志（与 Studio 一样隐藏屋顶）
views = [(259,36,1.65,180,-5,.8), (247,36,1.65,180,-16,.46),
         (185,3,1.65,90,-18,.8), (238,36,-2,180,-18,0),
         (19,4,1.65,90,-18,.2), (130,36,150,270,-90,0,True)]
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(viewport={"width":1280,"height":720}, device_scale_factor=1)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("request", lambda r: errors.append(r.url) if r.url.startswith("http") and not r.url.startswith(base+"/") else None)
    page.goto(base)
    page.evaluate("""async () => {
      const {scene,crowds} = await import('/scene_builder.js')
      const {renderer} = await import('/renderer.js')
      const {maskRatio} = await import('/virtual_camera.js')
      const venue = await fetch('/api/venues/pit1').then(r=>r.json())
      const canvas = document.createElement('canvas')
      canvas.style.cssText='position:fixed;inset:0;width:1280px;height:720px;z-index:99999'
      document.body.append(canvas)
      const engine=renderer(canvas)
      engine.build(scene(venue))
      engine.setLook('pit1_s25','normal',{timeoutMs:15000})
      if(!await engine.whenReady(20000)||canvas.dataset.look!=='pit1_s25') throw Error('材质未就绪')
      window.checkView=async ([x_m,y_m,z_m,yaw_deg,pitch_deg,crowd_density,overhead=false])=>{
        const p={x_m,y_m,z_m,yaw_deg,pitch_deg,crowd_density,overhead}
        const c=crowds(venue,p,12,[],null,{version:'pit1_s25',seed:4613,origin:p,time:12})
        const draw=()=>engine.render(p,c.out,58)
        const nextFrame=()=>new Promise(requestAnimationFrame)
        for(let i=0;i<2;i++){await nextFrame();draw()}
        let total=0
        for(let i=0;i<10;i++){
          await nextFrame()
          const start=performance.now()
          draw()
          total+=performance.now()-start
        }
        const avgMs=total/10
        const occlusion=maskRatio(engine.render(p,c.out,45,true))
        const square=engine.render(p,c.out,45,'720×720')
        draw()
        if(canvas.dataset.look!=='pit1_s25'||square.width!==720) throw Error('渲染回退或抓拍异常')
        return {avgMs,occlusion,visitors:c.dots.length}
      }
    }""")
    for i, view in enumerate(views, 1):
        result = page.evaluate("v=>window.checkView(v)", view)
        print(i, result)
        page.screenshot(path=out / f"{i:02}.png")
    browser.close()
    assert not errors, errors
```

按浏览器显示节拍每帧调用一次，逐机位预热 2 帧、取随后 10 次 CPU 提交均值，目标 < 1 ms。脚本打印原始结果，退出码只检查运行错误。此处包含浏览器可能的阻塞，不测 GPU 完成时间、截图读回或整页帧率。静态无人视角遮挡率应为 0。有人物实际挡住 45° 取景框时才要求非零。若样例中没有遮挡，移动机位对准人群后复查。时延超限先看批次与视锥，不能以减少截图或删掉角色轮廓达标。
