"""Focused offline checks. No engine, browser service or external model required."""

import asyncio
import base64
import copy
import json
import os
import re
import subprocess
from pathlib import Path

import httpx
import pytest

from evorealm.studio.server import FIXTURES, STUDIO, create_app

SAMPLE = "sample_pit1_bundle"
RUN = f"/api/runs/{SAMPLE}"
JOB = dict(venue_id="pit1", route_id="sample_pit1", condition_id="realistic")
WEB = STUDIO / "web"


@pytest.fixture
def request_local(tmp_path):
    app = create_app(tmp_path, offline=True)

    def call(path, **kwargs):
        async def send():
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1"
            ) as client:
                return await client.request("POST" if kwargs else "GET", path, **kwargs)

        return asyncio.run(send())

    return call


def test_offline_catalog_and_engine_boundary(request_local, tmp_path):
    for name in ("ideal", "realistic"):
        config = json.loads((FIXTURES / "conditions" / f"{name}.json").read_bytes())
        assert config["ble"]["scan_interval_s"] == 2
    call = request_local
    assert call("/").status_code == 200
    sites = call("/api/venues").json()
    assert {s["venue_id"] for s in sites} == {"pit1", "asian_art_sf"}
    for site in sites:
        assert call("/api/venues/" + site["venue_id"]).json() == site
    assert {"ideal", "realistic", "stress"} <= {c["condition_id"] for c in call("/api/conditions").json()}
    assert {r["venue_id"] for r in call("/api/routes").json()} == {"pit1", "asian_art_sf"}
    real = tmp_path / "src/evorealm/venues/pit1"
    real.mkdir(parents=True)
    spec = call("/api/venues/pit1").json()
    (real / "venue.json").write_text(json.dumps(dict(spec, name="merged")))
    assert call("/api/venues/pit1").json()["name"] == "merged"
    assert call("/api/venues/missing").status_code == 404


def test_route_validation_and_storage(request_local, tmp_path):
    call = request_local
    spec = call("/api/routes/sample_pit1").json()
    assert call("/api/routes", json=spec).status_code == 409
    spec["route_id"] = "my_walk"
    saved = call("/api/routes", json=spec)
    assert saved.status_code == 200
    assert saved.json() == call("/api/routes/my_walk").json()
    path = tmp_path / "artifacts/sim_custom_routes/my_walk.json"
    before = path.read_bytes()
    for field, invalid in [
        ("route_id", "../sample"),
        ("schema_version", "v0"),
        ("duration_s", 12),
        ("events", [{"kind": "user_question", "t_s": 1}]),
        ("events", [{"kind": "photo_capture", "t_s": 180}]),
        ("events", [{"kind": "invalid", "t_s": 1}]),
        ("task_profile", "x"),
    ]:
        assert call("/api/routes", json=dict(spec, **{field: invalid})).status_code == 422
    for field, invalid in [
        ("x_m", 300),
        ("crowd_density", 1.1),
        ("pitch_deg", -91),
        ("t_s", 0),
        ("t_s", 0.5),
    ]:
        bad = copy.deepcopy(spec)
        bad["waypoints"][1][field] = invalid
        assert call("/api/routes", json=bad).status_code == 422
    assert path.read_bytes() == before


def test_bundle(request_local):
    call = request_local
    assert call("/api/runs").json()[0]["run_id"] == SAMPLE
    bundle = call(RUN).json()
    assert set(bundle) >= {"manifest", "summary", "trace", "motion_telemetry", "frames_index", "audio_slices"}
    assert bundle["manifest"]["fixture"] is True
    assert bundle["manifest"]["duration_s"] == 180
    for stream in ["trace", "motion_telemetry"]:
        assert [r["t_s"] for r in bundle[stream]] == list(range(180))
    rows = bundle["trace"]
    assert rows[12]["pos"]["facing"] == "背对坑"
    assert rows[63]["speech_progress"]["interrupted_at_s"] == 7
    assert rows[64]["said"] and rows[90]["heard"]["reason"] == "quiet"
    assert rows[171]["visual_state"]["phase"] == "matched"
    assert {pin["severity"] for pin in bundle["summary"]["anomalies"]} == {"red", "yellow"}
    assert [f["t_s"] for f in bundle["frames_index"]] == [12, 64, 169]
    assert bundle["frames_index"][0]["occlusion"] > 0.45
    for frame in bundle["frames_index"]:
        data = call(RUN + "/" + frame["frame_path"]).content
        assert data.startswith(b"\xff\xd8") and data.endswith(b"\xff\xd9")
        assert b"\x01\x0e\x01\xe0" in data


def test_media_and_traversal(request_local, tmp_path):
    folder = tmp_path / "artifacts/sim_runs/audio_test"
    (folder / "audio").mkdir(parents=True)
    (folder / "frames").mkdir()
    (folder / "manifest.json").write_text("{}")
    (folder / "audio/guide.wav").write_bytes(b"RIFF")
    (folder / "opening.mp4").write_bytes(b"video")
    (folder / "summary.json").write_text('{"audio_slices":[{"path":"opening.mp4"}]}')
    (folder / "frames/link.jpg").symlink_to(folder / "manifest.json")
    root = "/api/runs/audio_test/"
    assert request_local(root + "audio/guide.wav").content == b"RIFF"
    assert request_local(root + "audio/opening.mp4").content == b"video"
    for suffix in [
        "frames/link.jpg",
        "frames/..%2Fmanifest.json",
        "audio/..%5Cguide.wav",
        "frames/manifest.json",
        "audio/%2e%2e%2fopening.mp4",
        "frames/%2Fetc%2Fpasswd",
    ]:
        assert request_local(root + suffix).status_code == 404


def test_upload_atomic_pack_and_multipart(request_local, tmp_path):
    url = "/api/virtual-camera/upload"
    photo = request_local(RUN + "/frames/t0012_01.jpg").content
    item = dict(
        t_s=7,
        anchors=["东端"],
        occlusion=0.6,
        blur=0.2,
        jpeg_base64="data:image/jpeg;base64," + base64.b64encode(photo).decode(),
    )
    for bad in [dict(item, jpeg_base64="bad"), dict(item, t_s=-1), dict(item, blur=2)]:
        assert request_local(url, json={"frames": [item, bad]}).status_code == 422
    assert not list((tmp_path / "artifacts/sim_frame_packs").iterdir())
    saved = request_local(url, json={"frames": [item, item]}).json()
    path = Path(saved["frame_pack_dir"])
    index = json.loads((path / "index.json").read_text())
    assert [(f["t_s"], f["seq"]) for f in index] == [(7, 1), (7, 2)]
    assert index[0]["anchors"] == ["东端"] and index[0]["occlusion"] == 0.6
    assert (path / index[0]["frame_path"]).read_bytes() == photo
    response = request_local(
        url,
        files={"photo": ("../malicious.jpg", photo, "image/jpeg")},
        data={"index": '{"frames":[{"t_s":21}]}'},
    )
    assert response.json()["frames"][0]["t_s"] == 21
    assert not (path.parent / "malicious.jpg").exists()


def test_local_crowd_tracks():
    for name in ("crowd_hall", "crowd_peak", "cough", "pass", "hmm", "guide"):
        path = WEB / "assets" / f"{name}.mp3"
        stream, = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-select_streams", "a", "-show_entries",
            "stream=codec_name,channels,duration", "-of", "json", str(path),
        ]))["streams"]
        assert stream["codec_name"] == "mp3"
        if name.startswith("crowd_"):
            assert stream["channels"] == 2 and 25 <= float(stream["duration"]) <= 35
        else:
            assert 0 < float(stream["duration"]) < 5


def test_local_modules_and_route_math():
    for path in WEB.rglob("*"):
        if not path.is_file() or path.suffix == ".mp3":
            continue
        data = path.read_bytes()
        assert not re.search(rb"https?://|(?:src|href)=[\"']//|@import", data)
        if path.suffix == ".js":
            subprocess.run(["node", "--input-type=module", "--check"], input=data.decode(), text=True, check=True)
    subprocess.run(
        ["node", "--experimental-default-type=module", "--input-type=module"],
        cwd=WEB,
        input="""
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compile,connected} from './route_editor.js'
import {pose,cameraPose} from './fpv_player.js'
import {sampleRoute} from './virtual_camera.js'
const {venue,route}=JSON.parse(readFileSync('../fixtures/runs/sample_pit1_bundle/manifest.json'))
assert.equal(connected(venue,{x_m:245.5,y_m:36},{x_m:4,y_m:36}),false)
const nodes=route.waypoints.map(({t_s,...p},i)=>({...p,travel:route.waypoints[i+1]?.t_s-t_s,
  terminal:i===route.waypoints.length-1,hold:0,tags:route.events.filter(e=>e.t_s===t_s)}))
assert.equal(compile(venue,nodes,route,'测试').duration_s,180)
assert.deepEqual(sampleRoute(route,t=>t),[12,64,169])
const p=pose(route,12)
assert.equal(p.yaw_deg,0)
assert.equal(cameraPose(p,12.1,{rms:1}).z_m,1.65)
assert.equal(pose(route,61).x_m,210)
for(let t=0;t<route.duration_s;t++)assert.ok(pose(route,t).true_speed_mps<=1.78)
""",
        text=True,
        check=True,
    )


def test_final_runs_and_original_receipts(request_local, tmp_path):
    base = tmp_path / "artifacts/sim_runs"
    first = base / "older"
    last = base / "final/latest"
    for i, path in enumerate([first, last]):
        path.mkdir(parents=True)
        manifest = path / "manifest.json"
        manifest.write_text("{}")
        os.utime(manifest, (1_900_000_000 + i,) * 2)
    for key in ("wire", "decisions", "visual_calls"):
        assert request_local("/api/runs/older").json()[key] is None
    (last / "wire.jsonl").write_text('{"t_s":4,"id":"x"}\n{"t_s":5,"id":"x"}\n')
    (last / "decisions.jsonl").write_text('{"at_s":4.25}\n')
    (last / "visual_calls.json").write_text('[{"frame_path":"frames/a.jpg"}]')
    record = request_local("/api/runs/latest").json()
    assert [x["t_s"] for x in record["wire"]] == [4, 5]
    assert record["decisions"] == [{"at_s": 4.25}]
    assert record["visual_calls"] == [{"frame_path": "frames/a.jpg"}]
    entries = request_local("/api/runs").json()
    assert [r["run_id"] for r in entries][:2] == ["latest", "older"]
    assert [r["has_trace"] for r in entries][:2] == [False, False]
    (first / "trace.jsonl").write_text("")
    (last / "trace.jsonl").write_text('{"t_s":0}\n')
    assert [r["has_trace"] for r in request_local("/api/runs").json()][:2] == [True, False]


def test_outside_and_nonwalkable_gap(request_local, tmp_path):
    site = request_local("/api/venues/pit1").json()
    site["bounds_m"]["width"] = 253
    dest = tmp_path / "src/evorealm/venues/pit1"
    dest.mkdir(parents=True)
    (dest / "venue.json").write_text(json.dumps(site))
    route = request_local("/api/routes/sample_pit1").json()
    route["route_id"] = "outside"
    last = route["waypoints"][-1]
    last.update(x_m=258, y_m=36)
    assert request_local("/api/routes", json=route).status_code == 200
    for x in [262, 274, -20]:
        last.update(x_m=x)
        assert request_local("/api/routes", json=route).status_code == 200
    for x in [115, 290, -29]:
        last.update(x_m=x)
        assert request_local("/api/routes", json=route).status_code == 422


def test_fault_route_contract_and_corrupt_run_isolation(tmp_path, request_local):
    from pydantic import ValidationError
    from evorealm.studio.server import Execution, Route

    path = STUDIO.parent / "venues/pit1/routes/pit1_fault_twin_20min.json"
    route = Route.model_validate_json(path.read_bytes())
    assert len(route.events) == len(json.loads(path.read_bytes())["events"])
    assert Execution(**JOB, latency_s=15).latency_s == 15
    with pytest.raises(ValidationError):
        Execution(**JOB, latency_s=15.1)
    base = tmp_path / "artifacts/sim_runs"
    for key, body in [("broken", b"{"), ("invalid", b"[]"), ("complete", b'{"duration_s":5}')]:
        folder = base / key
        folder.mkdir(parents=True)
        (folder / "manifest.json").write_bytes(body)
    entries = {r["run_id"] for r in request_local("/api/runs").json()}
    assert {"complete", SAMPLE} <= entries and not {"broken", "invalid"} & entries
    html = (WEB / "index.html").read_text()
    required = re.findall(r'<input\b(?=[^>]*type="number")(?=[^>]*\brequired\b)[^>]*>', html)
    assert len(required) == 1 and 'id="seed"' in required[0]
    assert all(field not in html for field in ("turnLimit", "photoLimit", "charLimit"))


def test_auto_stop_frame_candidates_include_full_profile(tmp_path):
    app = create_app(artifacts=tmp_path, offline=True)

    async def get():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1"
        ) as client:
            return await client.get(
                "/api/routes/pit1_fault_twin_20min?stop_candidates=fault_twin&device_profile=full_motion_ble"
            )

    result = asyncio.run(get())
    assert result.status_code == 200
    times = result.json()["stop_candidates"]
    assert times and times == sorted(set(times)) and 0 <= times[0] < times[-1] < 1200


def test_real_studio_controls_and_replay():
    source = b"\n".join(p.read_bytes() for p in WEB.rglob("*") if p.is_file() and p.suffix != ".mp3")
    for banned in ("sawtooth", "/live/step", "runs/execute",
                   "请先在实走设置中修正参数", "视觉耗时上限", "起播上限", "离线配音", "浏览器预览语音"):
        assert banned.encode() not in source
    subprocess.run(["node", "--experimental-default-type=module", "--input-type=module"], cwd=WEB,
                   check=True, text=True, input="""
import assert from 'node:assert/strict'
import {enter,receipt} from './live.js'
import {audioSource,sound} from './fpv_player.js'
const point=x_m=>({x_m,y_m:0})
const events=[point(0),point(0),point(0)],gate={}
assert.equal(enter(events,point(2.5),0,gate,true),undefined)
const first=enter(events,point(2.5),1,gate,false)
assert.equal(first,events[0])
first.status='sent'
for(let t=2;t<=40;t++)assert.equal(enter(events,point(t%2?2.55:2.45),t,gate,false),undefined)
enter(events,point(4),41,gate,false)
assert.equal(enter(events,point(2),42,gate,false),events[1])
events[1].status='failed'
enter(events,point(4),43,gate,false)
assert.equal(enter(events,point(2),44,gate,false),undefined)
assert.equal(enter(events,point(2),57,gate,false),events[2])
for(const text of ['安静','继续讲吧'])assert.equal(receipt({text},'task.completed')[0],'ok')
assert.deepEqual(receipt({text:'开始导览'},'task.completed'),['ok','静默启动导览'])
assert.equal(receipt({},'presentation.command',{text:'当前无法开启导览。'})[0],'failed')
assert.equal(receipt({},'task.failed')[0],'failed')
assert.equal(receipt({kind:'photo_capture'},'sent')[0],'sent')
let plays=0
global.Audio=class {paused=true;pause(){}play(){plays++;return Promise.resolve()}}
const slice={path:'audio/0001.mp3',start_s:1,end_s:3,source_type:'say'}
const run={audio_slices:[slice],run_id:'case'}
const player=sound(()=>{})
player.sync(run,2,1)
assert.equal(plays,0)
assert.equal(audioSource(run,2),'本段无录制音频')
slice.source_type='minimax'
player.sync(run,2,1)
assert.equal(plays,1)
assert.equal(audioSource(run,2),'录制语音')
""")


def test_real_camera_contract():
    from io import BytesIO
    from PIL import Image
    from fastapi import HTTPException
    from evorealm.studio.server import jpeg_bytes

    for size in ((480, 270), (720, 720), (270, 480), (720, 480)):
        out = BytesIO()
        Image.new("RGB", size).save(out, "JPEG")
        data = base64.b64encode(out.getvalue()).decode()
        if size in ((480, 270), (720, 720)):
            assert jpeg_bytes(data) == out.getvalue()
        else:
            with pytest.raises(HTTPException):
                jpeg_bytes(data)

def test_studio_acoustic_controls_and_location():
    subprocess.run(["node", "--experimental-default-type=module", "--input-type=module"], cwd=WEB,
                   check=True, text=True, input="""
import assert from 'node:assert/strict'
import {locationLabel,syncSeek,evidence} from './hud_pip.js'
const wire=[{frame:{messageId:'a'}},{frame:{payload:{messageId:'a'}}},{frame:{messageId:'b'}}]
assert.deepEqual(evidence({trace:[{heard:{message_id:'a'}}],wire},0).命令与回执,wire.slice(0,2))
import {periodicNoise,disturbance} from './acoustics.js'
assert.equal(locationLabel({location:'展厅',area:{name:'东端'}}),'展厅')
assert.equal(locationLabel({area:{name:'东端',nodeId:'east'}}),'东端')
assert.equal(locationLabel({area:{nodeId:'east'}}),'east')
assert.equal(locationLabel({area:'东端'}),'东端')
assert.equal(locationLabel({area:{},hall:{}}),'')
assert.equal(periodicNoise('quiet',10000),undefined)
assert.equal(periodicNoise('hall',44),undefined)
assert.equal(periodicNoise('peak',14),undefined)
assert.equal(periodicNoise('hall',45,()=>.25).type,'vad_false_trigger')
assert.equal(periodicNoise('peak',15,()=>.25).type,'ambient_asr_bleed')
assert.equal(disturbance('vad_false_trigger').text,'')
assert.ok(disturbance('ambient_asr_bleed').text.length)
const seek={setAttribute(k,v){this[k]=v}}
global.document={getElementById:()=>seek}
syncSeek(8.25)
assert.equal(seek.value,8.25)
assert.equal(seek['aria-valuenow'],seek.value)
""")


def test_s17_radio_levels_and_titles(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from evorealm.noise import Scanner
    from evorealm.schemas import BLE, Beacon
    from evorealm.studio import live_real

    assert "M01" in live_real.beat_titles()
    config = BLE(physical_rf=True, drift_probability=0, dropout_probability=0, filter_s=1,
                 scan_seq_enabled=True, scan_interval_s=1)
    b = Beacon(sn="580", zone_id="inside", x_m=1, y_m=1, radius_m=15)

    def samples(level):
        radio = Scanner([b], SimpleNamespace(seed=7, ble=config))
        if level:
            radio.set_signal_level(level)
        rows = []
        for t in range(200):
            radio._radio(t, dict(x_m=1, y_m=1, crowd_density=0), attach=False)
            rows.append(radio.filtered_rssi.get("580"))
        return rows

    radio = Scanner([b], SimpleNamespace(seed=7, ble=config))
    radio._radio(0, dict(x_m=1, y_m=1, crowd_density=0), attach=False)
    initial = radio.filtered_rssi["580"]
    for level, delta in (("strong", 6), ("weak", -8), ("poor", -16), ("standard", 0)):
        radio.set_signal_level(level)
        assert not radio.history
        assert radio.filtered_rssi["580"] == pytest.approx(initial + delta)

    default = samples(None)
    assert default == samples("standard")
    losses = []
    for level, offset in (("strong", 6), ("standard", 0), ("weak", -8), ("poor", -16)):
        rows = samples(level)
        losses.append(rows.count(None))
        for value, base in zip(rows, default):
            if value is not None:
                assert value == pytest.approx(base + offset)
    assert losses[0] == losses[1] == 0 < losses[2] < losses[3] < 200
