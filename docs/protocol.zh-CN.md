# EvoRealm 开放物理世界设备-智能体 WebSocket 协议规范 (v2.0)

> **[English](protocol.md) · [简体中文](protocol.zh-CN.md)**

EvoRealm 通过单一双向 JSON WebSocket 连接（`--agent-ws`）将 **三维物理世界数字孪生运行时** 与任何 **多模态智能体**（机器人、手机实时镜头助手、现场空间终端或穿戴设备）彻底解耦。你可以用 Python、TypeScript、Go、Rust 或 Java 编写自己的智能体，无需导入任何 EvoRealm 内部代码。

---

## 1. 连接与建链握手

当在工作台启动会话或通过 `evorealm actor start` 启动自动评测时，EvoRealm Studio 会作为 WebSocket **客户端**主动连接你的智能体服务地址：

```text
ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws?orderSn=<会话单号>&deviceSn=<虚拟设备号>
```

*(本机回环支持任意路径，例如 `ws://127.0.0.1:8790/ws`。非本机回环地址须使用 `wss://` 并显式加入 `EVOREALM_ALLOWED_WS_HOSTS` 白名单；如需鉴权可通过 `EVOREALM_AGENT_TOKEN` 自动附带 Bearer 令牌。)*

上下行所有帧统一采用标准 JSON 信封：

```json
{
  "protocolVersion": "2.0",
  "type": "<消息类型>",
  "messageId": "550e8400-e29b-41d4-a716-446655440000",
  "orderSn": "evorealm-demo-01",
  "deviceSn": "studio-device-01",
  "sessionId": "active-session-uuid",
  "timestamp": "2026-12-29T10:00:00.000Z",
  "ackRequired": false,
  "payload": {}
}
```

接受 WebSocket 握手后，**智能体服务端**首先下发一帧 `session.open` 激活设备会话：

```json
{
  "protocolVersion": "2.0",
  "type": "session.open",
  "messageId": "open-001",
  "sessionId": "sess-9a8b7c",
  "payload": {
    "capabilities": ["walkV1", "singleFrameV1"]
  }
}
```

---

## 2. 上行消息（3D 物理运行时 → 你的智能体）

| `type` | 触发时机 | 核心 `payload` 字段 |
| :--- | :--- | :--- |
| `state.report` | 会话建立后、佩戴/激活切换或响应 `get.state` | `phase` (`"IDLE"` \| `"PLAYING"`), `wearing` (`bool`), `capabilities`, `bootId`, `apkVersion` |
| `environment.event` (`event="ble"`) | 约每 2 秒一次室内蓝牙信标扫描窗 | `beacon`: `[{bluetoothSn, major, minor, distance}]`, `scanSeq`, `sampleElapsedMs` |
| `environment.event` (`event="motion"`) | 激活状态下步态变化或里程心跳 | `trustedState` (`STOPPED` \| `SLOW_WALK` \| `NORMAL_WALK` \| `FAST_WALK`), `walkEpoch`, `walkDistanceM`, `turnSeq`, `pathDelta`: `[{seq, x, y, walkedM?}]`, 可选 `headYawDeg` |
| `environment.event` (`event="gps"`) | 室外定位或过期定位故障注入 | `geo`: `{longitude, latitude, accuracyM, locatedAt, coordinateSystem, status, usable}` |
| `environment.event` (`event="photo_capture"`) | 响应 `device.get_frame` 或自动/手动快门 | `imageUrl`（跨进程回环地址 `http://127.0.0.1:<端口>/api/studio/local-frames/<key>.jpg`）, `captureId`, `captureElapsedMs`, `capturedAtMs`, `origin` (`"requested"` \| `"ambient"`), 可选 `requestId` |
| `environment.event` (`event="photo_capture_result"`) | 按需抓拍忙、未就绪或超时失败回执 | `requestId`, `status` (`"busy"` \| `"not_worn"` \| `"expired"` \| `"unsupported"`), `reason` |
| `user.event` | 用户提问、控制口令、轻触打断、停稳触发或界面语种同步 | `text`, 可选 `requestId`（纯手势打断 `scene="stop", text=""` 时不含 `requestId`）, `origin` (`"user"` \| `"motion"` \| `"local_auto"` \| `"ui_lang"`), 可选 `imageUrl` 与 `scene` (`"intention"` \| `"stop"`）。*注：为真实还原物理麦克风收音，路人串音同样以 `origin="user"` 送达，智能体需凭语义语境自主过滤串音，无作弊标签。* |
| `presentation.command.reply` | 语音播报真实生命周期回执 | `messageId` (对应播报指令), `phase` (`"started"` \| `"finished"` \| `"interrupted"` \| `"rejected"` \| `"failed"`), 可选 `cause` |
| `message.ack` / `session.pong` | 消息确认与心跳响应 | `{"messageId": "..."}` / `{}` |

---

## 3. 下行消息（你的智能体 → 3D 物理运行时）

| `type` | 用途 | 核心 `payload` 字段 |
| :--- | :--- | :--- |
| `session.open` | 建立逻辑会话并分配 `sessionId` | `capabilities` (`["walkV1", "singleFrameV1"]`) |
| `device.get_frame` | 请求实时抓拍一张第一视角 3D 画面 | `requestId` (唯一请求号), `ttlMs` (超时毫秒数，如 `2500`) |
| `presentation.command` | 发起语音播报（自动打断上一条未播完语音） | `text`, 可选 `requestId`, `speechSource` (`"proactive"` \| `"qa"` \| `"control"`), `responseMeta`: `{"expert": "tour" \| "qa" \| "vision" \| "direct_reply", "cardId"?: "...", "subjectName"?: "...", "showEntryNameTitle"?: bool}` |
| `llm.stream.start` / `llm.stream.delta` | 可选流式字幕增量推送 | `requestId` 或 `taskId`, `delta` |
| `task.completed` / `task.cancelled` | 无声控制完成回执（如 `ui_lang` 或停稳帧确认） | `requestId`, 可选 `status` |
| `get.state` / `session.ping` | 主动查询设备状态 / 心跳探测 | `{}` |

*(可选调试遥测：仅当路径为 `/api/evorealm/v1/realtime/ws` 时，Studio 会探测一次 `GET /_evorealm/perception`，一旦返回 `404` 立即停止轮询，绝不刷屏外部智能体日志。)*

---

## 4. 随仓参考实现

- **零密钥离线中英双语演示脑（约 200 行）**：[`src/evorealm/agents/demo_agent.py`](../src/evorealm/agents/demo_agent.py)
- **BYOK 通用多模态大模型接入样板（约 220 行）**：[`examples/agents/byok_openai_agent.py`](../examples/agents/byok_openai_agent.py)
