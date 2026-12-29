# 一号坑内置基准剧本与漫游底图（共 10 套）

在仓库根目录执行 `evorealm bootstrap --verify`（或 `python -m evorealm.bootstrap_examples --verify`）。清单第一列是本地短码，第二列是可直接传给 `evorealm actor start --case-key` 的名字，下一行 JSON 可直接放入批测请求 `items`。

## 一、全流程漫游底图与综合考卷（6 套）

| 意图文件 | 路线时长 | 观察重点 |
| --- | ---: | --- |
| [live_walk_5min_east_north](live_walk_5min_east_north.json) | 5:00 | 零预设事件漫游底图：从东台到北廊，最适合虚拟真人首次看画面即兴提问 |
| [live_walk_11min_five_zones](live_walk_11min_five_zones.json) | 11:30 | 零预设事件漫游底图：五展区完整穿行，换视角、问细节、再回主线 |
| [live_walk_50min_full_hall](live_walk_50min_full_hall.json) | 50:00 | 零预设事件漫游底图：全景慢逛，长静默、走走停停耐力底图 |
| [exam_quickstart_multi_turn](exam_quickstart_multi_turn.json) | 7:15 | 综合冻结考卷：讲中追问、改题材、赶时间压缩、混合请求 |
| [exam_stage4_dual_route_and_ledger](exam_stage4_dual_route_and_ledger.json) | 7:45 | 综合冻结考卷：先拍后隔 3 秒问、独立带图问、局部展开、全程偏好与道别 |
| [exam_50min_endurance](exam_50min_endurance.json) | 50:00 | 综合冻结考卷：人墙遮挡、路人串音、西门暂离、回馆续讲与长程交付 |

## 二、子系统专项隔离考卷（`subsystem/` · 4 套）

| 意图文件 | 路线时长 | 观察重点 |
| --- | ---: | --- |
| [subsys_1_pure_walk_pacing](subsystem/subsys_1_pure_walk_pacing.json) | 7:40 | 零问答纯走逛节奏、转头俯看眼耳对齐、人墙遮挡克制与离馆收声 |
| [subsys_2_control_fulfillment](subsystem/subsys_2_control_fulfillment.json) | 8:00 | 时长压缩、简短/详细风格切换与控制口令实时兑现 |
| [subsys_3_interrupt_quiet_resume](subsystem/subsys_3_interrupt_quiet_resume.json) | 8:10 | 播报中打断、静音保持、恢复续讲不复读不跳段 |
| [subsys_4_yield_and_etiquette](subsystem/subsys_4_yield_and_etiquette.json) | 7:50 | 路人串音过滤、突发避让礼仪与并发状态恢复 |

三张 `live_walk_*` 漫游底图都设 `events: []`，传感器与模型自主开讲照常运行。全部内置剧本默认可在零密钥 `demo` 下开箱运行；当你通过 `evorealm studio --agent-ws ws://...` 或 `evorealm actor start --case-key <name> --agent-ws ws://...` 指定外部智能体时，会保持完全相同的路线、种子与环境指纹直接考你的外部智能体，生成的运行结果可直接用 `evorealm analyze --compare "$RUN_A" "$RUN_B"` 做单变量同卷对照。

单独编译与校验某一份剧本：

```sh
evorealm compile check --input src/evorealm/examples/scenarios/live_walk_5min_east_north.json --json
evorealm compile publish --input src/evorealm/examples/scenarios/live_walk_5min_east_north.json --json
evorealm compile verify --case "$CASE_SHA256" --json
```

[场景编排](../../../../.agents/skills/evorealm-scenario-authoring/SKILL.md) · [真人演练与进化闭环](../../../../.agents/skills/evorealm-self-evolution/SKILL.md) · [开箱指南](../../../../README.md)
