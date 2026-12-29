---
name: evorealm-scenario-authoring
description: 在当前 EvoRealm 工作树编写仿真用例和场景，一句话造路线，校验、发布或复跑本地冻结剧本。
---

# EvoRealm 场景说明书

1. 协作窗负责理解原话，编译器只在本地处理 JSON。先区分草拟、发布和实际运行的授权。意图中不得放凭据、隐私、订单、路径、代码。
2. 核实目标工作树和分支，在其根目录使用项目 Python 与 Node ≥22.12。若未自动发现，显式读取本树 `.agents/skills/evorealm-scenario-authoring/SKILL.md`，不复制到全局。无正确工作树或权限只交草案。
3. 运行 `evorealm compile describe --venue pit1 --json`（或 `python -m evorealm.compile_scenario describe --venue pit1 --json`）。以本次 schema、points、kinds 为准，核实场馆和能力。示例中的 lighting 默认 normal，可选 bright、dim。实拍替换图不随光照改变。
4. 保留原话，逐项映射站位、停留、动作、路线秒与环境。歧义时列出候选位置。精确转头和定时拍摄关闭随机头动及自动拍摄。东门进场和收尾另计。有口令时用导览分钟数生成开场，中途西门回馆站稳默认等 23 秒再发续讲口令。缺能力逐项明说，禁止偷换或丢弃。
5. 用 `evorealm compile check --input - --json` 从标准输入预检，按错误位置和最短时长修正。发布前用人话复述路线、默认假设、时间预算和未决项，仍有歧义只交草案。获准后运行 `evorealm compile publish --input intent.json --json`。
6. 交付标题、短码、完整摘要与警告。用 `evorealm compile verify --case <完整摘要> --json` 核验。Studio 设置中刷新并选择冻结剧本，复跑沿用原案，修改从意图另发。logs/evorealm-studio/sim_cases 和 photo_packs 仅本机保存，logs/ 不随仓库流转。发布不会自动运行，未经授权禁止启动真实导览和批测。

## 编排速查

- 东门入场首站为 `east`，首站不填 `via` 或 `pace`。后续站按 `paces_mps` 选慢走 0.58、常走 1.2 或快走 1.63 m/s。末站留到结束用 `hold_s: "rest"`。
- x 向东、y 向南，朝向 0° 东、90° 南、180° 西、270° 北。`north161` 靠近北廊中部偏西，`north182` 靠近北廊纵队偏西，重名时说明选点。
- `when.at_s` 从路线起点算，`when.stop` 配 `offset_s` 从该站停稳算。「安静」须配「继续讲」或「继续导览」，总时长至少为导览秒数加暂停秒数。5 分钟导览暂停 18 秒至少要 318 秒。
- 查 `event_notes` 选动作。`user_stop_tap` 轻触镜腿只打断当前播报，整场继续。`remaining_time` 询问剩余时间。`ambient_bleed` 从 `ambient_fragments` 按台词选 b1–b8，无需手写台词。
- `crowd_levels` 中 low、normal、peak 对应 0.20、0.46、0.80。停留时用 `crowd_shuffle`，wall 为前排人墙堵停 0.95，rail 为挤到栏杆前看展 0.46。
- 画幅支持 480×270 和 720×720，乘号可用小写 x。纯 3D 填 `photo_pack: null`。指定实拍标签前先查 `photo_packs` 的 `tags_by_zone`，确认同区有对应照片。
- 选填的 `photo_tag` 和 `asr_profile` 可省略或传 null。仅拍照或带图提问可指定照片标签。`lighting` 可省略，不能传 null。
- 复盘时分开看测试完成情况与告别状态。`complete` 配 `closing_missed` 表示走完全程，但告别未完整确认。

## V1 数字孪生

- 沿用下例，将 `env.target` 设为 `demo`（默认内置演示脑，也可在执行 `evorealm actor start --agent-ws ws://...` 或 `evorealm studio --agent-ws ws://...` 时直接将该冻结考卷路由给外部被测智能体，亦可直接在意图 JSON 中填 `env.target: "custom_ws"`）、`env.profile` 设为 `glasses_v1_digital_twin`。默认 `commandless_start: true`，设 `guide_minutes: null`，按 duration_s 观察自动开讲和回馆续讲。填写分钟数仅约束路线预算。测口令时设为 false 并填写分钟数。
- env.entry_mode 默认 `east_arrival`。就地戴镜选 `mid_visit_wear`，删掉 approach_from_east，首站选 east、column、repair 等馆内站，并同步调整事件引用。完整默认值见 describe 的 demo_defaults。
- env.auto_capture 控制低频备图，on_demand_capture 与 motion_auto_recog 默认开启。测试在讲时并发上报停稳可设 stop_while_speaking 为 true。
- env.v1_faults 可填 camera_busy、silent_drop、unbound_first、gps_stale_replay 布尔值，以及 cold_start_ms（0 或 1000–3000）和 upload_slow_ms（0–60000）整数。
- 一号坑默认仅东端 580 和出口 585。中途戴镜要测多区蓝牙时，显式设置 `env.v1_faults.dense_beacons: true` 并标注为压测布局。北廊信标由两区共用，只能定位到厅。未绑定信标和无明确归属的展品返回空。
- 事件同样填 id 和 when。`wear_toggle` 配 wearing 布尔值，`gps_stale_replay` 重放 20 分钟前的室外点，`camera_fault` 配 `"v1_faults":{"camera_busy":true}` 等相机故障，下一次传空对象清除。
- `stray_hall_beacon` 只向下一次扫描注入模拟二号坑信标 6590。断网时 `gps_stale_replay` 等复连。
- 短程默认定长观察，全场完播设 `env.wait_for_end: true`。用 user_command 按原话测试「我只剩3分钟了」「缩短到3分钟」「简短点」「后面讲详细点」等，实际效果核对服务端回执。
- 南北廊的 `offset_m` 为相对所选地点的米数，东正西负。非首站 `gaze_offset_deg` 为走到该站时相对行进方向的偏角（顺时针为正，整数 ±90°）。向西每站偏移 -6 米，常走并设 -90° 可面朝南连续侧行。hold_s、at_s、站点 offset_s 支持半秒。
- 动态 when 选 `{"on_get_frame":1,"offset_ms":300}`、`{"after_speech_s":25}`、`{"on_speech_end":1,"offset_s":2}` 或 `{"tour_remaining_window_s":[12,15]}`，分别对应第 1 次按需拍照后 300 毫秒、导览起声满 25 秒、第 1 段播完 2 秒、当前段余 12–15 秒。以回执核实首次触发。转头、人群、暂停续讲配对和指定实拍标签仍按固定时间编排。
- 运行 `evorealm bootstrap --verify` 初始化 [十套内置漫游底图、综合考卷与子系统专项考卷](../../../src/evorealm/examples/scenarios/README.md)。[真人手控、双小白与 A/B](../evorealm-self-evolution/SKILL.md) 使用相同短码。[新建地图](../evorealm-stylized-3d-map/SKILL.md) 后另验编译器支持，目前仅 pit1。

## S25 有口令例子

```json
{
  "schema_version": "tour_sim.scenario_intent.v1",
  "venue_id": "pit1",
  "source_text": "一号坑导览十分钟，东台看半分钟，沿北廊到纵队前停两分钟，停下十秒拍照问‘为什么站成一列？’，开场满 3 分钟断网 8 秒，再沿北廊到北侧俑阵听完。",
  "title": "北廊纵队带图提问与断网",
  "guide_minutes": 10,
  "duration_s": 600,
  "seed": 4613,
  "env": {
    "target": "demo",
    "profile": "glasses_v1_digital_twin",
    "commandless_start": false,
    "voice": "female-shaonv",
    "noise": "quiet",
    "signal": {
      "ble": "standard",
      "wifi": "full"
    },
    "crowd": "normal",
    "photo_pack": null,
    "photo_size": "480×270",
    "auto_capture": false,
    "natural_head": false,
    "approach_from_east": true,
    "lighting": "normal"
  },
  "stops": [
    {"id":"start","point":"east","hold_s":30},
    {"id":"look","point":"column","via":"north","pace":"normal","hold_s":120},
    {"id":"end","point":"north161","via":"north","pace":"normal","hold_s":"rest"}
  ],
  "events": [
    {
      "id": "ask",
      "kind": "user_question",
      "when": {
        "stop": "look",
        "offset_s": 10
      },
      "with_photo": true,
      "text": "为什么站成一列？"
    },
    {
      "id": "cut",
      "kind": "network_disconnect",
      "when": {
        "at_s": 180
      },
      "duration_s": 8
    }
  ]
}
```
