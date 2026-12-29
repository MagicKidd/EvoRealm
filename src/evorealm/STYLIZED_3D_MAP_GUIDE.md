# EvoRealm 3D 地图与双层画风总引导（Stylized Game World × Realistic Artifacts）

> **给未来制作新地图的工程师与 Agent**：接到为 EvoRealm 制作二号坑、三号坑、新博物馆展厅或升级 3D 场景的任务时，请同时加载可复用 Skill [`.agents/skills/evorealm-stylized-3d-map/SKILL.md`](../../.agents/skills/evorealm-stylized-3d-map/SKILL.md) 与范例代码 [`references/code_examples.md`](../../.agents/skills/evorealm-stylized-3d-map/references/code_examples.md)。

---

## 1. 设计定位：为什么采用「双层画风」？

EvoRealm 的 3D 场景同时服务两个截然不同的使用者：**看屏幕的真人开发者/体验者**，以及 **AR 眼镜摄像头背后看图识物的 VLM 导览模型**。

- **文物与展坑本体（写实层）**：兵马俑、陶马、战车、夯土隔梁、坑底秦砖、发掘探方与修复区残片尽可能还原真实博物馆原貌与古朴质感——**严禁擅自虚构上彩**。在同一观察位置逐项核对虚拟相机抓拍、真实展品与导览词。
- **展厅外围与现代游客（精致卡通 3D 游戏层）**：走廊、入口广场、闸机、导视牌、小卖部、树木天空与游客群像采用《双人成行》×《双点博物馆》×《小王子》风格的精致卡通游戏美术（4.5 头身可爱手办比例、零恐怖谷五官、细腻针织毛毡与缝线微缩纹理、明快治愈色块）。Apple M5 Metal 上的单帧 CPU 提交预算为 `< 1 ms`，每个机位需单独验证。

### 一号坑终版双层画风标杆效果

| 视角 | 验收要点 | 效果标杆 |
|---|---|---|
| **双层同框标杆** | 廊道针织卡通游客 × 下方写实灰陶军阵，共用日光与大气雾无缝衔接 | ![双层画风](../../.agents/skills/evorealm-stylized-3d-map/references/images/01_dual_layer_hero.jpg) |
| **坑内写实军阵** | 零虚构杂色、古朴灰陶/土褐陶、旧木战车、暗铜马缰、夯土层理与秦砖 | ![写实军阵](../../.agents/skills/evorealm-stylized-3d-map/references/images/02_realistic_pit_army_chariot.jpg) |
| **写实文物特写** | ~7 头身写实雕塑比例、单片札甲压纹系带、风化木底座、原生 PBR 清晰度 | ![文物特写](../../.agents/skills/evorealm-stylized-3d-map/references/images/03_realistic_artifact_closeup.jpg) |
| **卡通游客近景** | 4.5 头身手办感、256² 针织织物肌理、相机镜头高光、包袋缝线与鞋带 | ![游客近景](../../.agents/skills/evorealm-stylized-3d-map/references/images/04_stylized_visitors_knit.jpg) |
| **展厅设施与人群** | 圆角青瓷闸机、双面正字导视牌（防镜像）、远景保持完整双腿剪影 | ![展厅人群](../../.agents/skills/evorealm-stylized-3d-map/references/images/05_stylized_hall_entrance.jpg) |
| **俯视微缩沙盘** | 清爽晴空底色、立体云朵绿树、整洁建筑切面与完整方阵格局 | ![俯视沙盘](../../.agents/skills/evorealm-stylized-3d-map/references/images/06_overhead_diorama.jpg) |

---

## 2. 核心源码架构与模块边界

| 文件路径 | 职责 | 制作新地图时如何改 |
|---|---|---|
| `src/evorealm/venues/<venue_id>/venue.json` | 场馆坐标、步行走廊、分区、碰撞障碍、展品点位、视觉锚点 | **新建地图主入口**；`studio/server.py` 自动扫描暴露 `/api/venues/<venue_id>` |
| `src/evorealm/venues/<venue_id>/beacons.json` | 蓝牙信标坐标与绑定信息（可选） | 按真实场馆信标布设填写 |
| `src/evorealm/studio/web/mesh_kit.js` | 43 套低模高审美几何原语（位置+单位法线+UV） | 复用既有原语；新增文物或建筑异形件时通过 `loft`/`block` 补充 |
| `src/evorealm/studio/web/scene_builder.js` | 将 `venue.json` 编译为静态展厅、屋顶、分格文物 LOD 与动态游客人群 | 复用 `pit_hall` / `gallery_rooms`，或新增新 `archetype` 构建器 |
| `src/evorealm/studio/web/renderer.js` | Three.js `r187` WebGL2 渲染器、双层着色器分流、本地程序化纹理、`InstancedMesh` 批处理与离屏抓拍 | 维护双层材质分流（`excavationFinish` vs `paint`）、三档光照与 `maskRatio` Alpha 契约 |
| `src/evorealm/studio/web/assets/pbr/` | 本地 CC0 PBR 贴图与环境图（0 外网 CDN） | 如新增本地静态贴图，同步记录 CC0 来源与摘要（参考 `s25_pbr_SOURCES.md`） |
| `src/evorealm/studio/web/collision.js`、`fpv_player.js`、`virtual_camera.js`、`redlines.js`、`twin.js` | 仿真物理、碰撞、虚拟相机、考官红线与协议层 | **红线禁区：新地图视觉制作严禁修改这些底层仿真引擎文件与 `src/` 目录** |

---

## 3. 材质编码与双层渲染速查表

`scene_builder.js` 每个实例以 12 个浮点数编码 `[x, y, z, w, d, h, r, g, b, yaw, tilt, materialId]` 推入批处理流：

| `materialId` | 语义 | 本地纹理来源 | 写实坑内分支（`excavated`） | 卡通展厅/游客分支 |
|---|---|---|---|---|
| `0` | 纯色平滑面（皮肤、头发、圆角小件、树冠） | 无（实例色） | — | `paint` 暖冷包裹 + 边缘轮廓光 |
| `1` | 夯土隔梁 / 遗址土方 | `assets/pbr[/s25]/rammed_earth` | `lightHall` 连续层理 + 原生 PBR + 墙根 AO | — |
| `2` | 廊道花岗岩地砖 | `assets/pbr[/s25]/granite_walkway` | — | `lightHall` 砖缝倒角 + `paint` 柔和肌理 |
| `3` | 金属（栏杆、相机镜头、氧化青铜车饰） | 256² 程序化锤纹 `reliefMaps(false)` | `weatheredFinish` 氧化暗青铜（无荧光边） | `paint` 柔和金属微光 |
| `4` | 玻璃（护栏、展柜、保护舱） | `MeshPhysicalMaterial` 清漆透明 | 仅混 RGB，保留 Alpha 遮挡通道 | 同左 |
| `5` | 陶土文物（兵马俑素身、陶马、残片） | `assets/pbr[/s25]/terracotta_clay` | `excavationFinish` + `weatheredFinish` 古朴灰陶 | — |
| `6` | 脚底/物体柔和接触阴影贴片 | 128² 径向渐变 `softMap(false)` | 统一落地接触阴影 | 统一落地接触阴影 |
| `7` | 坑底秦砖 | `assets/pbr/qin_brick` | 真实砖缝 + 去饱和青灰写实 | — |
| `8` | 秦俑札甲 | `terracotta_armor` + 128² `plateMap` | 单片甲叶 UV 压纹与系带 + `weatheredFinish` | — |
| `9` | 发掘淤土 / 灰土层 | `assets/pbr/excavation_silt` | 写实泥土颗粒 + 阴影调制 | — |
| `10` | 木材（战车旧木 vs 展厅木栏/小卖部） | `assets/pbr/aged_wood` | 坑内 `z < 0` 走风化旧木写实 | 地上走温润手绘木板拼接纹 |
| `11` | 游客织物面料 | 256² 程序化针织 `reliefMaps(true)` | — | `paint` 毛毡针织手感 + `NoBlending / opacity:0.25` |
| `12` / `13` | 自发光灯带 / 天窗暖光束 | `softMap(true)` 加法混合 | 统一空间光感 | 同左 |
| `15` | 展厅高墙 / 拱顶内板 | `assets/pbr/hall_wall` | — | 暖灰细腻肌理 |
| `16` | 卡通游客面部 | 1024×512 `portraitMap()` | — | 零恐怖谷大眼高光 + 腮红微笑 |
| `17` | 透光天窗渐变玻璃 | 顶底暖金到晴空渐变着色器 | — | 消除过曝死白 |
| `32+` | 中英文双面导视牌图集 | 2048×1024 `atlas()` | — | 背面自动水平翻 UV 保证双面正字 |

---

## 4. 新建一张地图的落地检查清单

1. **目录与坐标规划**：
   - 确认场馆长宽（`bounds_m`）与 `walkable_corridors` 完全连通且按 `BODY_RADIUS = 0.45m` 核对人体中心到两侧实体的余量；
   - `fixtures[].bounds` 与 3D 实体（柱子、闸机、小卖部、石凳、栏杆）同源生成，避免“空气墙”或穿模；
   - `visual_anchors` 坐标精确落在对应文物核心位置，确保 `virtual_camera.js` 锚点命中准确。
2. **双层美术边界核查**：
   - 文物本体（坑内/展柜内）是否全部走写实材质且**零虚构彩绘**？
   - 游客、导视、闸机、绿树与周边是否具备《双人成行》/《双点博物馆》级精致卡通趣味？
   - `normal` / `bright` / `dim` 三档光照与 `#look=legacy` 回退是否全部无报错？
3. **性能与协议硬验收**：
   - 运行 6 机位无头 Chrome 抓拍脚本（参考 Skill `references/code_examples.md`）：
     - 全部视角 0 Console/Shader 错误、0 外域请求；
     - 1280×720 CPU `render()` 提交均值目标 **< 1 ms**，姿态、视角、画幅和计时方法必须可比；
     - 有人群视角离屏抓拍 `maskRatio` 返回真实非零遮挡率，无游客军阵视角 `maskRatio === 0`；
   - 跑通合同自测：
     ```bash
     node tests/tour_sim_v1_web.mjs
     node tests/tour_sim_redlines.mjs
     node tests/tour_sim_arcui.mjs
     git diff --stat -- src/   # 必须为空（0 字节）
     ```
   - 肉眼逐张审图通过后，方可进入阶段收口与提交评审。

## 5. 第二座场馆的接入核验

1. 从 [通用展柜与多厅场馆](venues/asian_art_sf/venue.json) 或 [遗址坑](venues/pit1/venue.json) 选最接近的一种。回到平面图核定比例、朝向、门洞和禁行区，再编写 [场馆骨架](../../.agents/skills/evorealm-stylized-3d-map/references/code_examples.md)。`venue_id`、目录、路线引用必须一致，另配自己的合法剧本与信标。不要把一号坑的史实或设备映射复制到新馆。
2. 按 [场景构建器](studio/web/scene_builder.js) 的 `scene()` 选择 `gallery_rooms` 或 `pit_hall`。前者按房间、隔墙、展柜生成，后者已有一号坑专用军阵、设施与导视坐标，换尺寸不会自动适配。逐件核对 [碰撞](studio/web/collision.js) 和 [可见性](studio/web/virtual_camera.js)，尤其检查门洞、展柜两侧和人墙后的视线。
3. [app.js](studio/web/app.js) 的 `visualProfile()` 只为指定尺寸的一号坑选择 `pit1_s25`。[renderer.js](studio/web/renderer.js) 还检查 `groups` 和地面下的材质批次。新展柜如需同层次质感，须显式分开文物批次和环境批次并验灯光，不能靠改 ID 套用。新馆静态预览、真实服务、冻结场景是三个检查点。现有 `compile_scenario` 只支持 `pit1`，不要对第二馆承诺直接批测。
4. 以下命令以现成多厅馆为例，换成新馆后重复。先验证 JSON 和同目录脚本，再在浏览器确认目录响应、进馆、走到第二厅、回头拍展品并退出。入口看得见不代表已能开团。

```sh
python -c "from pathlib import Path; from evorealm.schemas import VenuePack; v=VenuePack.model_validate_json(Path('src/evorealm/venues/asian_art_sf/venue.json').read_bytes()); print(v.venue_id, v.script_path)"
evorealm studio --port 8781 --slot map
# 另一个终端
curl -fsS http://127.0.0.1:8781/api/venues/asian_art_sf
node tests/tour_sim_v1_web.mjs
node tests/tour_sim_v1_pilot.mjs
git diff --stat HEAD -- src/
```

5. 用 [范例 5](../../.agents/skills/evorealm-stylized-3d-map/references/code_examples.md) 输出六机位，另在真实 Studio 走同一线路。记录机型、GPU、视口、DPR、光照、预热和计时次数。目标是单机位平均 CPU 提交 < 1 ms，另报 GPU/显示帧率和抓拍读回，三者不能互相推算。恢复旧地图时验证 `#look=legacy` 以及旧路线可用。

### 六机位示例的实测边界

一号坑示例在 Apple M5 Metal、Chrome 159 无头模式、1280×720、DPR 1、普通光照下，使用 Studio 页内独立画布。每个机位按显示节拍预热 2 帧，再记录 10 帧的 CPU 提交。一次运行中 01–06 的均值依次为 37.82、2.15、1.59、3.30、5.09、1.31 ms，**没有机位达到上述预算**。六张截图均生成，俯视机位按 Studio 的 `overhead` 标志隐藏屋顶，01 和 05 的抓拍遮挡率分别约 27.45% 和 0.61%。首版示例连续提交帧且漏传俯视标志，六个机位也均超预算，计时口径不同，不作快慢比较。

这是短样本检查。它不能证明稳定态帧率，不能分离渲染器、浏览器与驱动耗时。交付新地图时要保留各机位实测，不能用历史参考值或脚本退出码替代。
