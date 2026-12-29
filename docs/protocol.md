# EvoRealm Open Physical-World Device <-> Agent WebSocket Protocol (v2.0)

> **[English](protocol.md) · [简体中文](protocol.zh-CN.md)**

EvoRealm decouples the **3D Physical-World Digital-Twin Runtime** from any **Multimodal Agent** (robots, live-camera assistants, field terminals, or smart glasses) through a single bidirectional JSON-over-WebSocket connection (`--agent-ws`). Your agent can be written in Python, TypeScript, Go, Rust, or Java—zero EvoRealm imports required.

---

## 1. Connection & Handshake

When a session starts, EvoRealm Studio connects as a WebSocket **client** to your Agent endpoint:

```text
ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws?orderSn=<session_order>&deviceSn=<device_id>
```

*(Any path on loopback works, e.g. `ws://127.0.0.1:8790/ws`. Non-loopback hosts require `wss://` and explicit listing in `EVOREALM_ALLOWED_WS_HOSTS`; optional Bearer token authentication is supported via `EVOREALM_AGENT_TOKEN`.)*

Every message in both directions uses the same JSON envelope:

```json
{
  "protocolVersion": "2.0",
  "type": "<message_type>",
  "messageId": "550e8400-e29b-41d4-a716-446655440000",
  "orderSn": "evorealm-demo-01",
  "deviceSn": "studio-device-01",
  "sessionId": "active-session-uuid",
  "timestamp": "2026-12-29T10:00:00.000Z",
  "ackRequired": false,
  "payload": {}
}
```

Immediately after accepting the WebSocket connection, the **Agent** sends `session.open`:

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

## 2. Uplink Messages (3D Runtime Device → Your Agent)

| `type` | When Sent | Key `payload` Fields |
| :--- | :--- | :--- |
| `state.report` | After `session.open`, wear/active toggle, or `get.state` | `phase` (`"IDLE"` \| `"PLAYING"`), `wearing` (`bool`), `capabilities` (`string[]`), `bootId`, `apkVersion` |
| `environment.event` (`event="ble"`) | Every ~2s indoor beacon scan window | `beacon`: `[{bluetoothSn, major, minor, distance}]`, `scanSeq`, `sampleElapsedMs` |
| `environment.event` (`event="motion"`) | On gait change or 5s cadence while active | `trustedState` (`STOPPED` \| `SLOW_WALK` \| `NORMAL_WALK` \| `FAST_WALK`), `walkEpoch`, `walkDistanceM`, `turnSeq`, `pathDelta`: `[{seq, x, y, walkedM?}]`, optional `headYawDeg` |
| `environment.event` (`event="gps"`) | Outdoor / stale-GPS fault injection | `geo`: `{longitude, latitude, accuracyM, locatedAt, coordinateSystem, status, usable}` |
| `environment.event` (`event="photo_capture"`) | After `device.get_frame` or auto/manual shutter | `imageUrl` (`http://127.0.0.1:<port>/api/studio/local-frames/<key>.jpg`), `captureId`, `captureElapsedMs`, `capturedAtMs`, `origin` (`"requested"` \| `"ambient"`), optional `requestId` |
| `environment.event` (`event="photo_capture_result"`) | When an on-demand frame request fails/cancels | `requestId`, `status` (`"busy"` \| `"not_worn"` \| `"expired"` \| `"unsupported"`), `reason` |
| `user.event` | Spoken user utterance, control command, tap-to-stop, auto-stop, or UI language sync | `text`, optional `requestId` (omitted on bare tap-to-stop `scene="stop", text=""`), `origin` (`"user"` \| `"motion"` \| `"local_auto"` \| `"ui_lang"`), optional `imageUrl` & `scene` (`"intention"` \| `"stop"`). *Note: Realistic passerby acoustic bleed arrives over the microphone with `origin="user"` so agents must distinguish bystander chatter contextually without cheat tags.* |
| `presentation.command.reply` | Speech playback lifecycle receipt | `messageId` (of the command), `phase` (`"started"` \| `"finished"` \| `"interrupted"` \| `"rejected"` \| `"failed"`), optional `cause` |
| `message.ack` / `session.pong` | Transport acknowledgment / keepalive | `{"messageId": "..."}` / `{}` |

---

## 3. Downlink Messages (Your Agent → 3D Runtime Device)

| `type` | Purpose | Key `payload` Fields |
| :--- | :--- | :--- |
| `session.open` | Opens logical session & assigns `sessionId` | `capabilities` (`["walkV1", "singleFrameV1"]`) |
| `device.get_frame` | Requests an immediate live 3D POV camera capture | `requestId` (unique string), `ttlMs` (e.g. `2500`) |
| `presentation.command` | Speaks an utterance (preempting any prior speech) | `text`, optional `requestId`, `speechSource` (`"proactive"` \| `"qa"` \| `"control"`), `responseMeta`: `{"expert": "tour" \| "qa" \| "vision" \| "direct_reply", "cardId"?: "...", "subjectName"?: "...", "showEntryNameTitle"?: bool}` |
| `llm.stream.start` / `llm.stream.delta` | Optional low-latency live subtitle streaming | `requestId` or `taskId`, `delta` |
| `task.completed` / `task.cancelled` | Silent control completion (e.g. `ui_lang` or motion-stop ack without speech) | `requestId`, optional `status` |
| `get.state` / `session.ping` | Polls device state / transport heartbeat | `{}` |

*(Optional debug telemetry: Studio checks `GET /_evorealm/perception` once if your endpoint path is `/api/evorealm/v1/realtime/ws` and stops polling automatically on the first `404`.)*

---

## 4. Reference Implementations

- **Zero-Key Offline Bilingual Agent (~200 lines)**: [`src/evorealm/agents/demo_agent.py`](../src/evorealm/agents/demo_agent.py)
- **BYOK Multimodal LLM Agent (~220 lines)**: [`examples/agents/byok_openai_agent.py`](../examples/agents/byok_openai_agent.py)
