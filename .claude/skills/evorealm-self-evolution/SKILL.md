---
name: evorealm-self-evolution
description: 使用 EvoRealm V1 启动数字孪生仿真台，真人键鼠漫游、双小白游客临场注入与零剧透盲评、冻结考卷回归、单变量演法 A/B 及证据分流。
---

# EvoRealm V1 仿真、盲评与迭代

从仓库根目录运行。先读 [开箱指南](../../../README.md) 的依赖和服务前提。改路线读 [场景编排](../evorealm-scenario-authoring/SKILL.md)，换场馆读 [3D 地图](../evorealm-stylized-3d-map/SKILL.md)。评测外部 `--agent-ws` 智能体时保持仿真底座与考官规则稳定，禁止引入外部 CDN。

先区分本地预览、真实服务联调和真人佩戴。批测、导览、付费模型、语音、外发图像须有授权、上限与停止条件。外部 Agent、凭据、服务和真实设备不随仓库提供。

## A · 30 秒开箱路径（依赖就绪后）

```sh
evorealm bootstrap --verify
evorealm actor list-cases
evorealm studio --port 8780 --slot preview
```

在另一个终端运行 `curl -fsS http://127.0.0.1:8780/api/studio/cases`，核对十套内置示例（6 套全流程 + 4 套子系统专项）可选；用 `curl -fsSD - -o /dev/null http://127.0.0.1:8780/api/venues` 核对 `GET /api/venues` 返回 200 且含 `X-Studio-Batch: 1`（该接口仅支持 `GET`，勿用 `curl -I` 发 `HEAD`）；`GET /api/studio/live/active` 空闲返回 `{"active":false}`。这只证明 Studio 在运行。无账户可以在 Chrome 进入「设置与调试 → 冻结剧本 · 本机」，选「自由漫游 · 5 分钟东台至北廊」，拖到 02:30，点「查看 3D 与路线图」，再「退出回自由走」。预览时顶栏会写「真实调用」，不要点运行按钮。

第二台用 `evorealm studio --port 8781 --slot compare`，对应终端用 `export EVOREALM_PORT=8781` 或给 CLI 子命令前加 `--port 8781`。端口和槽名均须唯一，槽名只用字母数字、下划线、短横线，最多 32 字符。槽位分隔活动锁与批次状态，仍共享 `sim_cases` 和 `sim_runs`。同一槽一次一场，独立额度按实际并发相加。关闭用 Ctrl+C。

## B · 真人在 Chrome 边走边问

1. 在「实走评估」选一号坑。退出冻结预览。点画布，W/S 前进后退，A/D 横移，Q/E 或左右键转向，拖动鼠标转头与俯仰，Shift 跑，松键停。选「纯 3D」「45° AR 框」「ArcUI 眼镜」或「俯视」。输入框或对话框打开时先退出。
2. 在「设置与调试」选择目标（`内置零密钥双语演示脑 (Built-in Demo)` 或 `自定义外部 WebSocket Agent (--agent-ws)`）与 V1 数字孪生协议，核对声音、信号、光照、画幅与照片来源。可直接在东高台开启导览，或点「东门外」再向内走，观察到位、感知可信、自动开团和首声。无口令开场不要再补一句开场。
3. V 聚焦输入框，键入游客原话，按回车。勾「带图」再发会尝试传图，P 单拍。这里模拟语音识别后的文本输入，耳边是导览 TTS，支持环境底噪与路人串音；当前页面没有直录麦克风入口。空格或 B 打断本段，1–4 快捷调节简短、详细、安静、继续。
4. 沿北廊停步，改变人群密度，看遮挡后是否仍硬指物件。固定人墙用场景 `crowd_shuffle` 配 `wall`；临场可用 C 的 `crowd` 调密度。设备区摘镜、重戴，X 切断及恢复网络。记录动作当秒、耳边听到的内容和画面。自动测试中按移动键或接管会停止后续预设事件。
5. 实时看 HUD 的字幕、沉默计时、信号、按需补拍、停稳和复评。点「结束并保存 → 回放复盘 → 体检总表 → 当秒取证」查看整场裁决。检查 `completion`、`end_reason` 和告别交付，定长观察完成不表示全程告别已播完。

## C · 双小白自动演练与盲评

自动行走、发送、记录和统计由仓库工具承担。宿主 Agent 负责调度两个互相隔离的新上下文、传递允许的内容与执行 CLI。没有宿主时可人工逐步执行。脚本不会创建评委、请求模型或替人评分。

### 1. 演员观察，执行端注入

为小白 1 号选一份 [游客画像](references/persona_templates.md)。推荐用 [无预设底图](../../../src/evorealm/examples/scenarios/README.md)，也兼容含 `crowd_shuffle` / `ambient_bleed` 等预设环境事件的自定义编译剧本（临场 `inject` 不会中止后续预设环境事件），无需先打开网页，后台会启动独立 Chrome。下面各动作是按现场选择的例子，勿整段粘贴连发。

```sh
# 方式一：考内置演示脑；若 Studio 启动时带了 --agent-ws，则自动连接该外部智能体
evorealm actor start --case-key live_walk_5min_east_north
# 方式二：无需重启 Studio，直接指定外部智能体 WebSocket 地址运行同一套剧本（先确保你的 Agent 端口已启动）
evorealm actor start --case-key live_walk_5min_east_north --agent-ws ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws
evorealm actor observe --heard-only --save-frame logs/evorealm-studio/eye.jpg
evorealm actor inject ask --text "前面这一排是什么兵？" --with-photo
```

执行循环如下。

1. 从启动响应保留 `batch_id`，每 15–30 秒观察一拍，核对活动案例及 `allow_live_inject`。启动和保存时可能暂时 `active=false`，此时读返回的 `batch.items`。批次已换、预算到限、暂停或失败即停止注入，保留已发生的结果。通过 Studio「停止批测」终止自己的批次。
2. 观察包含位置、朝向、步态、设备、`speaking.text` 和已播秒数、`silence_s`、最近 8 段、正在覆盖的动作和注入回执。默认会返回在播全文，给演员传上下文时建议加 `--heard-only` 按已播秒数截断未听部分（防提前剧透）；`--raw` 还会显示内部观察。抓图超时 1.5 秒后服务可能返回上一张图，若有 `saved_frame_error` 勿用旧文件充数。**实时看图时差提醒**：`observe` → 读图 → 推理 → `inject` 往往消耗 15–20 秒真实墙钟且仿真时钟不暂停，因此预设短突发窗口（如 `crowd_shuffle` 人墙）建议设 ≥50 秒，或在看到目标画面后先 `inject pause` / `crowd` 稳住现场再拍照追问。
3. 演员每拍选一个动作或不动。执行端逐项校验，只投一次。`queued` 表示 2.5 秒内未收齐浏览器回执，按 `inject_id` 从下一拍追踪 `executed / degraded_text_only / failed`，禁止重发；`degraded_text_only` 表示带图上传失败后已自动降级纯文字发出并附真实 `requestId`。HTTP 超时同样先查回执。409 常见于纯冻结、接管、结束或没有自动行程。端口连不上先探活，422 查参数。
4. `start` 先向目标 Studio 校验短码对应的完整摘要，再发 `POST /api/studio/batch`，`allow_live_inject: true` 与 `items` 同级。`inject` 发往 `POST /api/studio/live/inject`。临场操作不接管自动行走。批次结束核对单项状态、`run_id`、`manifest.injected_actions` 和未执行项，未确认不能记成功。

下表每行接在 `python -m evorealm.live_actor_cli inject` 后。`--actor`、`--persona`、`--intent` 只留本地操作记录，勿填隐私。

| 动作示例 | 限制 |
| --- | --- |
| `ask --text "这排为什么面朝东？" --with-photo` | 照片可选，上传失败可能降为纯文字，检查回执 |
| `cmd --text "后面讲详细点"` | 与游客原话分开记录 |
| `stop` | 轻触打断当前播报 |
| `photo_capture` | 单拍，有同区实拍包时可加 `--photo-tag clear` |
| `wear --wearing false --duration 6` | V1，1–60 秒，可用 `--wearing true` 重戴 |
| `ambient_bleed --fragment b6` | 路人串音 b1–b8 |
| `network_disconnect --duration 8` | 1–30 秒 |
| `stray_hall_beacon` | V1，下一扫描窗的异厅信标 |
| `gps_stale_replay` | V1，过期定位 |
| `pause --duration 8` | ROUTE，0.5–60 秒 |
| `look --yaw-delta -45 --pitch -12 --duration 4` | ROUTE，0.5–30 秒，`--yaw` 与 `--yaw-delta` 二选一 |
| `pace --scale 1.3 --duration 10` | ROUTE，0.3–1.8 倍，1–60 秒 |
| `crowd --crowd 0.95 --duration 12` | ROUTE，密度 0–1，1–60 秒 |

停步与降速共享最多 120 秒延时预算。到期回线，核对实际轨迹。控制组不启用注入。

### 2. 独立收卷

用单项回执的真实编号设置 `RUN_ID`。演员先单独封存第一人称日记。执行端导出，盲评窗只接收 [锁定五维评委模板](references/locked_blind_rubric.md) 中的逐字 Prompt 与匿名实录，替换模板路径即可。

```sh
evorealm blind-export "$RUN_ID" logs/blind/visit.md
evorealm analyze "$RUN_ID" > logs/analysis.json
```

导出按 `messageId` 合并播报原文，保留同一请求的短接话与正式回答。打断优先已播文字，其次用 ffprobe 时长比例或字速估算。按回执区分随问上传、失败改纯文字与旧卷推定，先拍后问可能复用前图。可选 `--include-frames` 只复制最多八张已保存的 3D 抓拍到相邻目录，去元数据。实拍、未存帧和后台推断不能补画。冻结模板限定单文件，另行看图须独立约定评审口径。

严禁给小白 2 号传内部指标、原始日志、演员画像、日记或评分。先封存独立五维原答、时间与引文，再看程序检查。里程碑按标尺取 3 个全新独立评委的中位数，缺评明示；同模型隔离仍是 AI 评议，短卷的 40 分钟留存意愿是预测。演员和评委调用量分别记录。

## D · 冻结回归与单变量演法对照

默认从 [十套公开内置考卷与底图](../../../src/evorealm/examples/scenarios/README.md) 选一份（含 3 份综合考卷与 4 份子系统专项考卷）。也可按 [编排手册](../evorealm-scenario-authoring/SKILL.md) 编写新卷。固定种子、路线、事件、信号、光照、设备、画面来源、语音、委托、Agent 代码与预算。每批 1–3 份，不混普通路线，不覆盖物理与环境配置（仅允许通过 Studio `--agent-ws` 或 `actor start --agent-ws` 指向不同版本的被测外部 Agent）。

```sh
# 跑基线版 Agent A（例如端口 8790）
evorealm actor start --frozen --case-key exam_quickstart_multi_turn --agent-ws ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws
evorealm actor observe
# 跑进化候选版 Agent B（例如端口 8791，复用完全相同的 case_sha256 考卷指纹）
evorealm actor start --frozen --case-key exam_quickstart_multi_turn --agent-ws ws://127.0.0.1:8791/api/evorealm/v1/realtime/ws
evorealm actor observe
```

记录 A 与 B 的 `run_id`。也可启动第二台独立槽位 `evorealm studio --port 8781 --slot compare --agent-ws ws://127.0.0.1:8791/...` 并行跑卷。路线、事件、地图与其余环境配置完全锁死，仅被测 Agent 演法变更。

```sh
evorealm analyze "$RUN_A" "$RUN_B"
evorealm analyze --compare "$RUN_A" "$RUN_B"
```

第二条复用 Studio `diff.js`。要求 `comparable=true`、`reasons=[]`，另核 `changes` 仅有预期方法版本、摘要、目录及其可解释的工作树差异。人工接管、注入、事件漏触发、画面降级或委托变化均不作单变量结论。核查问答未答数、段间静默、导览占比和 `delivery_ledger` 各段计划、起播与完播。

### 扩展压力场景（设计清单，不计入内置六份）

- 东台无口令开团，检查双迎宾和在播补图。密集停稳，检查讲话中与安静时的识别差别。
- 按需拍照后 300 ms 撞上手拍，核对抢占回执和续讲。侧行转头 80°、遇人墙 40 秒，再检查视线和定位。
- 异厅信标、旧 GPS、西门暂离回馆，核对书签。摘镜撤拍、剩余 3 分钟改讲，核对复评和告别。

## 读报告与分流

- `examiner.rules` 沿用网页考官。V1 共 8 项，问答慢、打断后复读或跳段、异常冷场、提前讲完、现场图漏用、暂离误终结、停稳识别与导览冲突，另有纯调节确认慢。`ack_filler` 只算接话，实质等待看正式回答。`na` 或 `partial` 都保留。离线样本不作真实导览裁决。
- `three_link_attribution` 只按 `agent.jsonl` 的 `tour.director` 非写者行计数。逻辑序号可重置，不能按最大值求和或叠加 `decision_v1`。首通率分母为全部导演行。无拒稿、重试、降级、限流或兜底且有动作计首通。`compose_retry` 或 `backend_calls>1` 后有动作且无降级、限流、兜底计恢复，原拒稿原因仍保留。物理尝试与逻辑决策分列，缺字段不能反推费用。时延取本场已记录非负 `llm_ms`（含有值的失败），均值与最近秩 p50/p90/max，见样本数 n。
- `visual_funnel` 区分下行请求、送达、按需拍摄任务、导演实际带图及 match 分布。`speech_ratio_split` 按实际播放秒数除录制时长，网页 `speech_shares` 另以归类语音为分母。`path_delta_wire` 查每个步态周期序号。`redteam_watchdogs` 的 65/80、30 分钟后待命及 M16/M31/F04/F42 与数字、火灾、隔梁等措辞只作复核提示，须听原片段。缺文件见 `missing_files`。
- 汇总程序检查、演员日记、独立盲评，用请求号和时间对照原始记录。区分 Agent 行为、仿真器测量和网络问题，记录负责人和复验证据。把高价值突袭编成新卷。考官变更先离线重扫旧记录，确认被测版本变化才复考。连续 3 轮内部修补无体验进展即停，重查指标与现场瓶颈。
