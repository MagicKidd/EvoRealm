---
name: evorealm-stylized-3d-map
description: EvoRealm 3D 场馆与地图制作规范（双层画风：展品/文物本体尽可能写实、周围环境与游客打造为精致卡通 3D 游戏）。当为 EvoRealm 新建博物馆地图（如二号坑、三号坑、室内展厅或室外遗址公园）或升级 3D 场景与人物渲染时加载执行。
---

# EvoRealm 3D 地图与双层画风制作规范

本规范沉淀自兵马俑一号坑（`pit1`）经人工肉眼验收通过的终版视觉体系，供后续制作任何新场馆地图直接加载执行。配套详细架构引导见 [src/evorealm/STYLIZED_3D_MAP_GUIDE.md](../../../src/evorealm/STYLIZED_3D_MAP_GUIDE.md)，可直接套用的最小范例代码见 [references/code_examples.md](references/code_examples.md)。

---

## 一、核心视觉法则：双层画风（Dual-Layer Visual Doctrine）

**一句话总纲**：**文物/展品本体尽可能写实且 100% 忠于历史现状；周围展厅环境与现代游客打造成有意思、温润耐看的精致 3D 卡通游戏世界**，两者通过同一套天窗日光、空气透视雾效与扎实接触阴影无缝融合。

### 效果标杆参考（必看）

![双层画风总标杆：前景针织卡通游客 × 下方写实灰陶军阵](references/images/01_dual_layer_hero.jpg)
![写实坑内文物：灰陶兵马俑、旧木四马战车、夯土层理与青灰秦砖](references/images/02_realistic_pit_army_chariot.jpg)
![写实文物近景：分片札甲压纹系带、写实雕塑头型与风化木底座](references/images/03_realistic_artifact_closeup.jpg)
![卡通游客与门厅近景：4.5 头身手办比例、针织毛毡肌理、相机与缝线包袋](references/images/04_stylized_visitors_knit.jpg)
![展厅互动设施：圆角复古青瓷闸机、双面正字导视牌与明快人群](references/images/05_stylized_hall_entrance.jpg)
![俯视微缩沙盘：清爽晴空渐变、立体云朵绿树与整齐建筑切面](references/images/06_overhead_diorama.jpg)

### 1. 第一红线：文物/展品本体写实与史实零虚构（不可违背）
- **严禁擅自给文物虚构上色**：不得为了“卡通好看”给原本灰扑扑的文物涂上亮蓝、纯白、亮橘、荧光绿、鲜红等与当前真实展厅不符的颜色，防止与导览词及 AR 眼镜 VLM 识图冲突。
- **保留真实解剖比例与完整 PBR 肌理**：
  - 雕塑类文物保持真实比例（如秦俑约 7 头身写实头型、发髻/冠帽、衣领、拳指、绑腿、四马骨骼肌肉），**绝不套用游客的 Q 版卡通比例**；
  - 展品/遗址材质（`1` 夯土、`3` 氧化金属、`5` 陶土、`7` 秦砖、`8` 铠甲、`9` 淤土、`10` 旧木）走写实分支（`excavationFinish` + `weatheredFinish`），保留原生 mipmap 清晰度、本地 `albedo/normal/roughness` 与细密压纹（如 `plateMap` 札甲系带），**关闭卡通冷补色与强荧光轮廓光**，只保留克制真实的顶面浮尘提亮与环境遮蔽 AO。
  - 若某新场馆的真实文物本身确有鲜明色彩（如青花瓷、唐三彩、壁画），必须以真实馆藏现状为唯一色板依据，严禁凭空编造。

### 2. 周围环境与游客：精致 3D 卡通游戏世界（《双人成行》×《双点博物馆》×《小王子》）
- **4.5 头身手办比例 + 零恐怖谷面部**：
  - 游客统一采用 4.5 头身圆润比例（光滑头型、微收锥形裤腿、微外展 ~8° 鞋尖、严禁脱节胶囊腿与写实恐怖谷头）；
  - 面部贴图（`portraitMap` 1024×512 CanvasTexture）绘制于头部网格：大圆眼 + 白色双高光点 + 弧形眉 + 淡粉腮红 + 微笑弧线；
  - 至少 6–8 种鲜明发型/帽饰、5 套穿搭（连帽卫衣、围巾外套、连衣裙、双肩包、挂脖相机、斜挎方包）与 5 类观展动作（漫步、凭栏俯看、双手横屏拍坑、背手静赏、指点交流）；
  - **严禁 8 米香肠 LOD**：中远距离仅隐藏拉链/鞋带等微小零件，必须保留完整头、发型、上衣/裤子双色分层与双腿剪影。
- **手作微缩织物与建筑肌理（细腻干净、绝不脏噪）**：
  - 游客面料（`11`）与金属件（`3`）通过 256² 本地程序化 `reliefMaps`（针织纱线循环 / 锤纹金属）在线性空间生成微起伏 `map + roughnessMap + normalMap`，让近景呈现《双人成行》级毛毡/针织手感，且借助 mipmap 在中远景自然融合无闪烁；
  - 展厅廊道、闸机、导视牌、小卖部、栏杆、外广场与树木采用圆润倒角体块、明亮协调配色、柔和砖缝/木纹、暖金天窗主光 + 柔冷蓝紫暗部 + 暖金 Fresnel 轮廓光（游客 `0.61`，展厅 `0.12`）+ 扎实脚底与墙根接触阴影。

---

## 二、平台不可破坏契约与性能预算红线

开发任何新地图时，下列 6 条契约必须 100% 遵守：

1. **仿真内核零改动**：严禁修改物理步态（`fpv_player.js`）、碰撞内核（`collision.js` 算法）、考官红线（`redlines.js`）、数字孪生协议（`twin.js`/`live.js`/`autopilot.js`）及评测后端；仅新增或修改 `src/evorealm/venues/<new_venue>/` 与 `src/evorealm/studio/web/` 的场景/材质/几何构建代码。
2. **纯本地零外部 CDN**：所有 Three.js 模块（`vendor/three/` r187）、PBR 贴图（`assets/pbr/`）与程序化 Canvas/DataTexture 均纯本地加载，运行期外域网络请求必须为 `0`。
3. **离屏游客遮挡率 Alpha 契约（极易踩坑！）**：
   - `virtual_camera.js` 通过 `maskRatio(img)` 读取离屏抓拍目标的 Alpha 字节（`< 200` 记为游客遮挡）；
   - 所有游客材质**必须**设置 `m.blending = THREE.NoBlending; m.opacity = 0.25`（屏幕画布因 `alpha: false` 仍完全不透明，离屏抓拍内部稳定输出 `alpha ≈ 64/255`）。
4. **坐标与双面导视牌契约**：
   - 场馆统一采用 **x 向东、y 向南、z 向上（单位米）**，朝向 0° 东、90° 南、180° 西、270° 北；渲染器根节点执行一次 `model.scale.y = -1` 映射到 Three.js 右手系；
   - 悬空/双面导视牌（材质 `id >= 32`）必须在着色器中对 `!gl_FrontFacing` 做图集单元内水平 UV 镜像翻转，确保两面皆为正字。
5. **光照档位、回退与抓拍契约**：
   - 保持 `dataset.look`（一号坑为 `pit1_s25`）、`dataset.light`（`normal` / `bright` / `dim` 三档均须协调耐看）、`#look=legacy` 回退无报错、`whenReady()` 正常返回 `true`，以及 `480×270` 与 `720×720` 两种离屏抓拍正常。
6. **轻量 WebGL 性能预算**：
   - 静态建筑、文物与人群全走索引化顶点去重 `BufferGeometry` + 按 `shape:materialId[:pit]` 分流的 `InstancedMesh` 批处理；
   - 游客按视野球体（`radius = 2.25m`）做实例级视锥剔除；文物按 12m×12m 空间格做视锥剔除 + 3 级距离 LOD（`detail` / `mid` / `far`）；
   - 不引入重型多 Pass 后处理；Apple M5 Metal 1280×720 下单帧 CPU `render()` 提交耗时基线目标 **< 1 ms**。示例六机位未达标，见[计时记录与范围](../../../src/evorealm/STYLIZED_3D_MAP_GUIDE.md#六机位示例的实测边界)。

---

## 三、新建场馆地图标准化六步流程

先按 [总引导的接入核验](../../../src/evorealm/STYLIZED_3D_MAP_GUIDE.md) 确认范围。普通展厅从 [现有多厅地图](../../../src/evorealm/venues/asian_art_sf/venue.json) 起步。仅增加 JSON 不会接通一号坑专属材质、演法、传感器和冻结编译。扩展协议或场馆支持前先走架构确认。验收操作见 [仿真手册](../evorealm-self-evolution/SKILL.md)。

1. **Step 1 · 编写场馆数据与碰撞真相源**
   - 在 `src/evorealm/venues/<venue_id>/` 下创建 `venue.json`（可选配 `beacons.json`、`scenario_points.json`、`routes/*.json`）；
   - 精确填写 `bounds_m`、`walkable_corridors`、`zones`、`scene_3d`（`archetype`、`pit_rect` 或 `rooms`/`partition_walls`/`landmarks`、`fixtures[].bounds`、`visual_anchors`）；
   - `server.py` 会自动扫描 `venues/*/venue.json` 并通过 `/api/venues` 暴露，无需手改服务端路由。
2. **Step 2 · 划分「写实文物区」与「卡通游戏环境区」**
   - 在 `scene_builder.js` 中复用或按 `pit_hall` 或 `gallery_rooms` 选择构造器：建筑外壳、廊道、闸机、小卖部、树木、游客全部归入卡通游戏层；展坑/展柜内的文物实体与遗迹结构严格归入写实层（在 `renderer.js` `batches()` 中通过空间边界或材质标记 `excavated` 精准分流）。
3. **Step 3 · 建模与零 CDN 材质配置**
   - 优先复用 `mesh_kit.js` 现有 43 套几何原语（含圆角 `softBox`/`bevelBox`、卡通游客部件、写实雕塑部件）；新增部件须通过 `loft`/`block` 生成完整位置 + 单位法线 + UV，交由 `renderer.js` 自动索引去重；
   - 新增专属纹理优先使用 128²–512² 本地程序化 Canvas/DataTexture 或经授权的 CC0 静态本地图（如 Poly Haven，并记录来源摘要，参照 `src/evorealm/s25_pbr_SOURCES.md`）。
4. **Step 4 · 校准三档光照与空间氛围**
   - 复用或按场馆尺度微调 `lights`（`normal` 暖阳通透、`bright` 明亮晴空、`dim` 沉静典雅）、天空穹顶 `dome` 渐变、指数雾 `FogExp2` 与天窗/展柜聚光，确保俯视（`top`）与第一视角（`pure`/`ar`/`arc`）画面均衡。
5. **Step 5 · 自动化六机位抓拍与指标核检**
   - 启动隔离预览端口（如 `evorealm studio --port 8781 --slot map`，避开在途端口）；
   - 运行多机位无头 Chrome 抓拍脚本（见 [references/code_examples.md](references/code_examples.md) 第五节），至少覆盖：**入口人群、高台/主厅全景、展品与游客同框、核心文物近景特写、功能/修复区、俯视沙盘** 6 个机位，同时输出每机位 `avgMs`、游客 `occlusion` 遮挡率与 Console/WebGL 报错数（必须为 0）。
6. **Step 6 · 肉眼审美与协议回归验收（全部勾选方可交卷）**
   - [ ] **文物真实性**：肉眼检查文物近景图，确认零虚构杂色、比例庄重写实、PBR 纹理清晰且与导览词一致；
   - [ ] **游戏世界观感**：游客 4.5 头身可爱自然、针织/包袋/镜头细腻不脏、远景无香肠退化、导视牌正字可读、俯视具备微缩沙盘感；
   - [ ] **双层融合度**：同框图中写实文物与卡通游客光影方向、雾效与阴影接地自然融合，无割裂飘浮感；
   - [ ] **红线与测试**：核心仿真与考官引擎零破坏，`node tests/tour_sim_v1_web.mjs`、`node tests/tour_sim_redlines.mjs`、`node tests/tour_sim_arcui.mjs` 全过，离屏 `maskRatio` 正常，无外部网络请求，单帧提交耗时符合预算。
