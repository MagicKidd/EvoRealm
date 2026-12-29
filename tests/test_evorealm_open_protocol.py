"""End-to-end tests for EvoRealm's Open WebSocket Protocol, Zero-Key Demo Brain, BYOK Template, and Zero-Key Audio/Frame layers."""

from __future__ import annotations

import asyncio
import base64
import json
from pathlib import Path
import sys

import httpx
import pytest
import uvicorn
from websockets.asyncio.client import connect

from evorealm.agent_launcher import LaunchDenied, _QuietServer, agent, bind_local
from evorealm.oss_uploader import get_local_frame, upload
from evorealm.real_ws_client import Budget, transport
from evorealm.tts_minimax import SpeechSynth, build_silent_wav, estimate_speech_seconds


def test_transport_allowlist_and_loopback(monkeypatch):
    assert transport("ws://127.0.0.1:8790/ws") == "ws_local_plaintext"
    assert transport("wss://localhost:9443/ws") == "wss"
    with pytest.raises(ValueError, match="unapproved"):
        transport("wss://unlisted.example.com/ws")
    monkeypatch.setenv("EVOREALM_ALLOWED_WS_HOSTS", "agent.example.org")
    assert transport("wss://agent.example.org/ws") == "wss"
    with pytest.raises(ValueError, match="wss required"):
        transport("ws://agent.example.org/ws")


@pytest.mark.anyio
async def test_local_frame_staging_and_zero_key_wav_synth():
    budget = Budget(max_user_turns=5, max_oss_uploads=5, max_tts_chars=2000, max_wall_s=60)
    sample_jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
    timings: dict = {}
    url, meta = await upload(sample_jpeg, "", budget, timings=timings)
    assert "/api/studio/local-frames/" in url and url.startswith("http://127.0.0.1:")
    assert get_local_frame(url) == sample_jpeg
    assert meta["bucket"] == "local-loopback"
    assert timings["last_completed_stage"] == "verify"

    synth = SpeechSynth(budget=budget)
    record: dict = {}
    chunks = [c async for c in synth.stream("Welcome to EvoRealm!", record)]
    wav = b"".join(chunks)
    assert wav[:4] == b"RIFF" and wav[8:12] == b"WAVE"
    assert estimate_speech_seconds("你好世界，欢迎体验三维智能眼镜仿真") >= 1.2
    assert build_silent_wav(1.5)[:4] == b"RIFF"


@pytest.mark.anyio
async def test_builtin_bilingual_demo_agent_full_turn_lifecycle(tmp_path):
    manifest: dict = {}
    async with agent("demo", tmp_path, "o1", "evorealm-1.0.0", manifest, lang="en") as (ws_url, token):
        assert ws_url.startswith("ws://127.0.0.1:") and token == ""
        http_base = ws_url.split("/api/")[0].replace("ws://", "http://")

        async with connect(f"{ws_url}?orderSn=o1&deviceSn=d1") as ws:
            opened = json.loads(await ws.recv())
            assert opened["type"] == "session.open"
            sid = opened["sessionId"]

            # 1. BLE arrival at beacon 580 triggers device.get_frame + proactive English greeting
            await ws.send(
                json.dumps(
                    {
                        "protocolVersion": "2.0",
                        "type": "environment.event",
                        "messageId": "m-ble-1",
                        "sessionId": sid,
                        "payload": {"event": "ble", "beacon": [{"bluetoothSn": "580", "major": 1, "minor": 580, "distance": 2.1}]},
                    }
                )
            )
            frame_req = json.loads(await ws.recv())
            assert frame_req["type"] == "device.get_frame"
            proactive = json.loads(await ws.recv())
            assert proactive["type"] == "presentation.command"
            assert "East Overlook" in proactive["payload"]["text"]

            async with httpx.AsyncClient(trust_env=False) as client:
                perc = (await client.get(f"{http_base}/_evorealm/perception", params={"order_sn": "o1", "device_sn": "d1"})).json()
                assert perc["present"] is True and perc["hall"] == "Terracotta Pit 1"

            # 2. Switch dynamically to Chinese via user question with photo
            await ws.send(
                json.dumps(
                    {
                        "protocolVersion": "2.0",
                        "type": "user.event",
                        "messageId": "m-ask-zh",
                        "sessionId": sid,
                        "payload": {
                            "text": "这一排俑为什么面朝东方？",
                            "requestId": "req-zh-1",
                            "imageUrl": "http://127.0.0.1/local-frames/demo.jpg",
                        },
                    }
                )
            )
            qa_reply = json.loads(await ws.recv())
            assert qa_reply["type"] == "presentation.command"
            assert qa_reply["payload"]["requestId"] == "req-zh-1"
            assert "面朝东方" in qa_reply["payload"]["text"]

            # 3. Mute / Quiet etiquette + Resume fulfillment
            await ws.send(
                json.dumps(
                    {
                        "protocolVersion": "2.0",
                        "type": "user.event",
                        "messageId": "m-quiet",
                        "sessionId": sid,
                        "payload": {"text": "安静", "requestId": "req-q"},
                    }
                )
            )
            quiet_ack = json.loads(await ws.recv())
            assert quiet_ack["payload"]["speechSource"] == "control"

            await ws.send(
                json.dumps(
                    {
                        "protocolVersion": "2.0",
                        "type": "user.event",
                        "messageId": "m-resume",
                        "sessionId": sid,
                        "payload": {"text": "继续", "requestId": "req-r"},
                    }
                )
            )
            resume_ack = json.loads(await ws.recv())
            assert resume_ack["type"] == "presentation.command" and "接着" in resume_ack["payload"]["text"]

    logs = [json.loads(line) for line in (tmp_path / "agent.jsonl").read_text(encoding="utf-8").splitlines()]
    assert any(r["event"] == "tour.start" for r in logs)
    assert sum(r["event"] == "tour.director" for r in logs) >= 4


@pytest.mark.anyio
async def test_custom_ws_guard(tmp_path):
    with pytest.raises(LaunchDenied, match="custom_ws_url_required"):
        async with agent("custom_ws", tmp_path, "order-2", "evorealm-1.0.0", {}):
            pass


@pytest.mark.anyio
async def test_byok_openai_multimodal_agent_template(monkeypatch):
    root = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(root / "examples" / "agents"))
    import byok_openai_agent as byok

    captured_calls = []

    class DummyAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def post(self, url, headers=None, json=None):
            captured_calls.append((url, headers, json))
            req = httpx.Request("POST", url)
            return httpx.Response(200, json={"choices": [{"message": {"content": "I see the vanguard archers clearly ahead."}}]}, request=req)

    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-dummy")
    monkeypatch.setenv("OPENAI_BASE_URL", "https://mock-llm.local/v1")
    monkeypatch.setattr(byok.httpx, "AsyncClient", DummyAsyncClient)

    sock = bind_local()
    port = sock.getsockname()[1]
    srv = _QuietServer(uvicorn.Config(byok.create_byok_app(), host="127.0.0.1", port=port, log_config=None, access_log=False))
    task = asyncio.create_task(srv.serve(sockets=[sock]))
    try:
        while not srv.started:
            await asyncio.sleep(0.01)
        jpeg_b64 = base64.b64encode(b"\xff\xd8test\xff\xd9").decode("ascii")
        async with connect(f"ws://127.0.0.1:{port}/ws") as ws:
            opened = json.loads(await ws.recv())
            assert opened["type"] == "session.open"
            await ws.send(
                json.dumps(
                    {
                        "protocolVersion": "2.0",
                        "type": "user.event",
                        "messageId": "u1",
                        "payload": {"text": "What is in front of me?", "requestId": "r1", "imageUrl": f"data:image/jpeg;base64,{jpeg_b64}"},
                    }
                )
            )
            reply = json.loads(await ws.recv())
            assert reply["type"] == "presentation.command"
            assert "vanguard archers" in reply["payload"]["text"]
            assert captured_calls[0][2]["messages"][-1]["content"][1]["type"] == "image_url"
    finally:
        srv.should_exit = True
        await task
        sock.close()


@pytest.mark.anyio
async def test_cross_process_http_frame_route_and_runtime_defaults(tmp_path, monkeypatch):
    from evorealm.studio import server

    monkeypatch.setenv("EVOREALM_AGENT_WS", "ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws")
    monkeypatch.setenv("EVOREALM_LANG", "en")
    sock = bind_local()
    port = sock.getsockname()[1]
    monkeypatch.setenv("EVOREALM_PORT", str(port))

    app = server.create_app(artifacts=tmp_path)
    srv = _QuietServer(uvicorn.Config(app, host="127.0.0.1", port=port, log_config=None, access_log=False))
    task = asyncio.create_task(srv.serve(sockets=[sock]))
    try:
        while not srv.started:
            await asyncio.sleep(0.01)
        budget = Budget(max_user_turns=5, max_oss_uploads=5, max_tts_chars=2000, max_wall_s=60)
        sample_jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
        frame_url, _ = await upload(sample_jpeg, "", budget)
        assert frame_url.startswith(f"http://127.0.0.1:{port}/api/studio/local-frames/")

        async with httpx.AsyncClient(trust_env=False) as client:
            cfg = (await client.get(f"http://127.0.0.1:{port}/api/studio/runtime-defaults")).json()
            assert cfg["default_target"] == "custom_ws"
            assert cfg["default_agent_ws"] == "ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws"
            assert cfg["default_lang"] == "en"

            resp = await client.get(frame_url)
            assert resp.status_code == 200
            assert resp.headers["content-type"].startswith("image/jpeg")
            assert resp.content == sample_jpeg
    finally:
        srv.should_exit = True
        await task
        sock.close()


@pytest.mark.anyio
async def test_demo_agent_walk_distance_epochs_ambient_guard_and_asian_art(tmp_path):
    # 1. Pit 1: outdoor guard -> BLE 580 M01 -> walkDistanceM epoch progression M02 -> ambient noise ignored -> English Brief stays English
    async with agent("demo", tmp_path, "o2", "evorealm-1.0.0", {}, lang="en", venue_id="pit1") as (ws_url, _):
        async with connect(f"{ws_url}?orderSn=o2&deviceSn=d2") as ws:
            opened = json.loads(await ws.recv())
            sid = opened["sessionId"]

            # Outdoor motion at 1.0m before seeing beacon 580 must NOT trigger M01 prematurely
            await ws.send(json.dumps({
                "protocolVersion": "2.0",
                "type": "environment.event",
                "messageId": "m-out",
                "sessionId": sid,
                "payload": {"event": "motion", "trustedState": "STOPPED", "walkEpoch": 0, "walkDistanceM": 1.0, "pathDelta": [{"seq": 1, "x": 1.0, "y": 0.0}]},
            }))
            # Enter BLE 580 -> M01
            await ws.send(json.dumps({
                "protocolVersion": "2.0",
                "type": "environment.event",
                "messageId": "m-in",
                "sessionId": sid,
                "payload": {"event": "ble", "beacon": [{"bluetoothSn": "580", "major": 1, "minor": 580, "distance": 1.5}]},
            }))
            assert json.loads(await ws.recv())["type"] == "device.get_frame"
            m01 = json.loads(await ws.recv())
            assert m01["payload"]["responseMeta"]["cardId"] == "M01"
            await ws.send(json.dumps({
                "protocolVersion": "2.0",
                "type": "presentation.command.reply",
                "messageId": "rep-1",
                "sessionId": sid,
                "payload": {"messageId": m01["messageId"], "phase": "finished"},
            }))

            # Walk 32m in epoch 1 -> advances to M02!
            await ws.send(json.dumps({
                "protocolVersion": "2.0",
                "type": "environment.event",
                "messageId": "m-walk-32",
                "sessionId": sid,
                "payload": {"event": "motion", "trustedState": "SLOW_WALK", "walkEpoch": 1, "walkDistanceM": 32.0, "pathDelta": [{"seq": 2, "x": 32.0, "y": 0.0}]},
            }))
            assert json.loads(await ws.recv())["type"] == "device.get_frame"
            m02 = json.loads(await ws.recv())
            assert m02["payload"]["responseMeta"]["cardId"] == "M02"
            assert "North Corridor" in m02["payload"]["text"]

            # Chinese passerby ambient bleed must be ignored and must NOT switch session language to zh!
            await ws.send(json.dumps({
                "protocolVersion": "2.0",
                "type": "user.event",
                "messageId": "m-amb",
                "sessionId": sid,
                "payload": {"requestId": "req-amb", "origin": "ambient", "text": "兵马俑真壮观"},
            }))
            amb_ack = json.loads(await ws.recv())
            assert amb_ack["type"] == "task.completed"

            # English Brief command stays 100% English!
            await ws.send(json.dumps({
                "protocolVersion": "2.0",
                "type": "user.event",
                "messageId": "m-brief",
                "sessionId": sid,
                "payload": {"requestId": "req-brief", "text": "Keep it brief"},
            }))
            brief_reply = json.loads(await ws.recv())
            assert "concise mode" in brief_reply["payload"]["text"]

    # 2. Second Reference World `asian_art_sf` launches and speaks Gallery One card A01
    async with agent("demo", tmp_path, "o3", "evorealm-1.0.0", {}, lang="en", venue_id="asian_art_sf") as (ws_url2, _):
        async with connect(f"{ws_url2}?orderSn=o3&deviceSn=d3") as ws2:
            opened2 = json.loads(await ws2.recv())
            await ws2.send(json.dumps({
                "protocolVersion": "2.0",
                "type": "environment.event",
                "messageId": "m-art",
                "sessionId": opened2["sessionId"],
                "payload": {"event": "motion", "trustedState": "STOPPED", "walkEpoch": 0, "walkDistanceM": 0.5},
            }))
            assert json.loads(await ws2.recv())["type"] == "device.get_frame"
            a01 = json.loads(await ws2.recv())
            assert a01["payload"]["responseMeta"]["cardId"] == "A01"
            assert "Ceramics" in a01["payload"]["text"]


@pytest.mark.anyio
async def test_live_session_mid_walk_set_lang_does_not_crash():
    from types import SimpleNamespace
    from evorealm import scenario
    from evorealm.studio import live_real

    sent_frames = []

    async def fake_send(kind, payload):
        sent_frames.append((kind, payload))

    route = json.loads((scenario.PIT / "routes" / "sample_pit1.json").read_bytes()) if (scenario.PIT / "routes" / "sample_pit1.json").is_file() else {
        "route_id": "r1",
        "venue_id": "pit1",
        "title": "t",
        "duration_s": 60,
        "task_profile": {},
        "waypoints": [{"t_s": 0, "x_m": 245.0, "y_m": 36.0, "yaw_deg": 180.0, "pitch_deg": -15.0, "gait": "STOPPED", "crowd_density": 0.2, "facing": ""}],
        "events": [],
        "crowd_agents": [],
    }
    start = dict(
        target="demo",
        profile="glasses_v1_digital_twin",
        venue_id="pit1",
        route_id=route["route_id"],
        pose=route["waypoints"][0],
        config={"dense_beacons": True},
    )
    # Also verify dense_beacons fallback on asian_art_sf does not raise FileNotFoundError
    venues_map = lambda: {"pit1": scenario.PIT / "venue.json", "asian_art_sf": scenario.PIT.parent / "asian_art_sf" / "venue.json"}
    s_art = live_real.Session(None, dict(start, venue_id="asian_art_sf"), venues_map, None)
    assert len(s_art.beacons) >= 0

    s = live_real.Session(None, start, venues_map, None)
    opened = asyncio.Event()
    opened.set()
    s.device = SimpleNamespace(opened=opened, ws=object(), send=fake_send)
    await s.handle({"type": "set_lang", "lang": "en"})
    assert s.lang == "en"
    assert len(sent_frames) == 1 and sent_frames[0][0] == "user.event"
    assert sent_frames[0][1]["text"] == "lang:en"

    emitted = []
    async def fake_emit(kind, **kw):
        emitted.append((kind, kw))
    s.emit = fake_emit
    await s.record_director("activation", automatic=True, task_id="demo-1", activation_delay_s=0.12)
    assert s.decisions[-1]["stage"] == "activation" and s.decisions[-1]["automatic"] is True
