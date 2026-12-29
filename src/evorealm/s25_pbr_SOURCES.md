# 一号坑材质与固定天窗光照 · S25

2026-12-22 制作。仅用于新版 pit1。浏览器读取`studio/web/assets/pbr/s25/` 下的成品，运行时不请求外站。

## 纹理原件

以下 1K Diffuse 来自 [Poly Haven 资产库](https://polyhaven.com/license)，适用 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。允许商用、修改、再分发，无强制署名或相同方式共享要求。仅使用纹理文件，未使用站点预览图。取用日期同上，原件在内存中处理，表列原件 SHA-256 供溯源。

|作品|作者|输入文件|原件摘要|
|---|---|---|---|
|[Granite Tile 03](https://polyhaven.com/a/granite_tile_03)|Charlotte Baglioni|[JPEG](https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/granite_tile_03/granite_tile_03_diff_1k.jpg)|`bdb28bea17413f1a05b0498b43e9f61f253bb72d753d3bf6b555cbf5f3c9b1b4`|
|[Clay Floor 001](https://polyhaven.com/a/clay_floor_001)|Dimitrios Savva 摄影，Rico Cilliers 处理|[JPEG](https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/clay_floor_001/clay_floor_001_diff_1k.jpg)|`e8317f242a8260676ac6fa9c5370abe359520f201f22ca10bf5cdd47ee5b0481`|
|[Brown Mud Dry](https://polyhaven.com/a/brown_mud_dry)|Rob Tuytel|[JPEG](https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_mud_dry/brown_mud_dry_diff_1k.jpg)|`a56281b644de614787340f3db45e28d2f72ec32fc19a442f99002bae0ab11398`|
|[Grey Plaster](https://polyhaven.com/a/grey_plaster)|Rob Tuytel|[JPEG](https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/grey_plaster/grey_plaster_diff_1k.jpg)|`dcf34c5f3801cc43189f0edae3c430b602c827956e9d6ce4b89a85e53e952da9`|

## 展厅参考色

以下三组线性 RGB 均值常量为离线预计算的展厅环境色温锚点（东端高台、北廊、西端修复区），仓库内不包含或再分发任何第三方展厅照片像素。

|区域样本|左上起算的像素矩形，右下界不含|线性 RGB 平均值|
|---|---|---|
|east_platform_tone|33,212 至 104,255|0.16775, 0.18978, 0.21923|
|north_corridor_tone|108,117 至 184,231|0.20620, 0.19896, 0.17872|
|west_restoration_tone|247,65 至 267,131|0.08942, 0.08319, 0.06591|

## 制作和渲染约定

离线 Node + libjpeg-turbo。将原件解码到线性 RGB，用亮度除以环绕低通获得相对纹理。以展厅取色为底，叠加以下变化，用同源高度场的环绕中心差分制成切线空间 +Y 法线，粗糙度独立计算。三个输出均为 1024² JPEG 4:4:4，底色 sRGB，法线和粗糙度为非颜色数据。

- 2 granite_walkway 从 Granite Tile 03 避开旧缝重排两行两列，以 Grey Plaster 加入轻微磨耗，边缘渐弱，1.2 m 重复。廊道中心抛光由照度图蓝通道控制，避免每块砖中央自发亮。
- 1 rammed_earth 以 Clay Floor 001 和 Brown Mud Dry 的纹理叠加八层弯曲夯筑纹，按局部颗粒控制断续和边缘起伏，并用 Grey Plaster 调整表面风化。重复周期 3.8 m。
- 5 terracotta_clay 以 Grey Plaster 的灰尘与斑驳、旋转后的 Clay Floor 001 和少量 Brown Mud Dry 微颗粒塑造陶土表面，沿用原 UV。

materials.json 的 means 按材质编号记录最终 albedo JPEG 解码后三通道各自的算术平均，先将每个通道除以 255 得 x，再按 x ≤ 0.04045 时 x/12.92、否则 ((x+0.055)/1.055)^2.4 转线性。着色器按均值补偿，混入 40% 归一化参考色偏，保留实例色差。

hall_mask.png 为按 scene_builder.js 的屋顶分段和钢架间距计算的原创 2048×512 RGB8 非颜色图。原点在西北角，红为五条天窗亮带和 10 m 横架阴影，绿为表面明暗变化，蓝为通道磨亮程度。场馆坐标除以 (261,72)，不再翻转 Y。此图为氛围近似，未做现场光度测量。
