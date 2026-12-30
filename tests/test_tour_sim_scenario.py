"""Offline compiler, Studio contract and browser wire checks. Never open an Agent connection."""
import asyncio
from copy import deepcopy
import json
from pathlib import Path
import re
import subprocess
import sys
from types import SimpleNamespace
from urllib.parse import urlsplit

from fastapi import HTTPException
import httpx
import pytest

from tests.test_tour_sim_photo_pack import make_pack
from evorealm import cases, compile_scenario, scenario
from evorealm.studio import autopilot, batch as batch_module, live_real, server

SKILL = Path(".agents/skills/evorealm-scenario-authoring/SKILL.md").read_text()


def sample():
    return json.loads(SKILL.split("```json")[1].split("```")[0])


def node(code, data=None):
    return subprocess.check_output(
        ["node", "--experimental-default-type=module", "--input-type=module", "-e", code],
        cwd=scenario.WEB, input=json.dumps(data), text=True)


def test_skill_contract_and_schedule(tmp_path, monkeypatch):
    assert SKILL.startswith("---\nname: evorealm-scenario-authoring\ndescription:")
    assert len(SKILL.splitlines()) <= 95
    monkeypatch.setattr(cases, "ROOT", tmp_path)
    description = compile_scenario.main(["describe", "--venue", "pit1", "--json"])
    assert description["ambient_fragments"] == live_real.AMBIENT_FRAGMENTS
    assert description["crowd_levels"]["rail"] == {"density": .46, "label": "挤到栏杆前看展"}
    assert description["crowd_levels"]["wall"] == {"density": .95, "label": "前排人墙堵停"}
    assert description["paces_mps"] == {"slow": .58, "normal": 1.2, "fast": 1.63}
    assert description["compass_deg"] == {"0": "东", "90": "南", "180": "西", "270": "北"}
    assert set(description["event_notes"]) == set(description["kinds"])
    assert "不结束整场导览" in description["event_notes"]["user_stop_tap"]
    assert all(any(k in rule for rule in description["rules"]) for k in ("east", "暂停", "null"))
    assert description["photo_packs"] == []
    make_pack(tmp_path / "photo_packs", zone_id="north")
    assert compile_scenario.describe()["photo_packs"] == [
        dict(pack_id="pit", count=1, consent="faces_blurred", tags_by_zone={"north": {"backlit": 1}})]
    assert description["defaults"]["lighting"] == sample()["env"]["lighting"] == "normal"
    assert set(live_real.AMBIENT_FRAGMENTS) == {f"b{i}" for i in range(1, 9)}
    assert set(description["kinds"]) == {"user_question", "user_command", "photo_capture", "remaining_time",
        "user_stop_tap", "network_disconnect", "background", "unworn", "turn_head", "crowd_shuffle", "ambient_bleed",
        "wear_toggle", "gps_stale_replay", "camera_fault", "stray_hall_beacon"}
    assert set(json.loads(node("import {unsupported} from './autopilot.js';console.log(JSON.stringify([...unsupported]))"))) == autopilot.UNSUPPORTED
    venue = json.loads((scenario.PIT / "venue.json").read_bytes())
    anchors = {(a["x_m"], a["y_m"]) for a in venue["scene_3d"]["visual_anchors"]}
    assert len({scenario.xy(p) for p in description["points"].values()}) == 10
    for name, p in description["points"].items():
        if name not in ("earth61", "exit"):
            assert tuple(p["target"]) in anchors
    doc = sample()
    result = cases.compile_case(doc, tmp_path)
    del doc["env"]["lighting"]
    assert result == cases.compile_case(doc, tmp_path)
    doc["env"]["photo_size"] = "480x270"
    doc["events"][0].update(photo_tag=None, asr_profile=None)
    assert result == cases.compile_case(doc, tmp_path)
    doc["env"]["photo_size"] = "720x720"
    assert scenario.normalize(scenario.parse(doc))["env"]["photo_size"] == "720×720"
    doc["env"]["photo_size"] = "480×270"
    assert not (tmp_path / "sim_cases").exists()
    route = result["route"]
    assert [(e["kind"], e["t_s"]) for e in route["events"]] == [
        ("photo_capture", 120), ("user_question", 120), ("network_disconnect", 180)]
    assert route["task_profile"]["start_command"] == "开始导览10分钟"
    assert route["waypoints"][-2]["t_s"] == 261
    assert result["case_manifest"]["env"]["crowd_seed"] == 4613 ^ 0x43525744
    cases.publish(result, tmp_path)
    folder = tmp_path / "sim_cases" / result["case_sha256"]
    before = {f.name: f.read_bytes() for f in folder.iterdir()}
    cases.publish(result, tmp_path)
    assert before == {f.name: f.read_bytes() for f in folder.iterdir()}
    assert set(before) == {"case_manifest.json", "route.json"}
    (folder / ".DS_Store").write_bytes(b"metadata")
    cases.publish(result, tmp_path)
    assert (folder / ".DS_Store").read_bytes() == b"metadata"
    doc["env"]["lighting"] = "bright"
    newer = cases.compile_case(doc, tmp_path)
    assert newer["case_sha256"] != result["case_sha256"] and newer["route"] == route
    cases.publish(newer, tmp_path)
    rows = cases.catalog(tmp_path)
    assert len(rows) == 2 and rows[0]["latest"] and rows[0]["diff"] == "lighting"
    (folder / "route.json").write_bytes(before["route.json"]+b" ")
    assert sum(row["ready"] for row in cases.catalog(tmp_path)) == 1
    with pytest.raises(scenario.Problem):
        cases.publish(result, tmp_path)


def test_rejections_and_turn(tmp_path):
    doc = sample()
    with pytest.raises(scenario.Problem) as error:
        cases.compile_case(dict(doc, duration_s=300))
    assert "262秒" in str(error.value)
    assert error.value.data["code"] == "E_BUDGET" and error.value.data["min_duration_s"] == 600
    with pytest.raises(scenario.Problem) as error:
        cases.compile_case(dict(doc, events=[dict(kind="tts_failure", unknown=True)]))
    assert error.value.data["code"] == "E_UNSUPPORTED"
    for bad in [dict(seed=True), dict(duration_s="600"), dict(env=dict(doc["env"], lighting=None)), dict(extra=0)]:
        with pytest.raises(scenario.Problem):
            cases.compile_case({**doc, **bad})
    doc["source_text"] = doc["title"] = "这里不堵"
    doc["events"] = [dict(kind="turn_head", id="turn", when=dict(at_s=122), yaw_deg=270, pitch_deg=-13, duration_s=4)]
    for i, level in enumerate(scenario.DENSITY):
        doc["events"].append(dict(id="c"+str(i), kind="crowd_shuffle", level=level, when=dict(at_s=140+5*i), duration_s=3))
    route = cases.compile_case(doc, tmp_path)["route"]
    points = route["waypoints"]
    assert [(p["t_s"], p["yaw_deg"]) for p in points if 120 <= p["t_s"] <= 128] == [(120,90),(122,270),(126,270),(128,90)]
    assert route["events"][0]["t_s"] == 122
    assert [p["t_s"] for p in points if re.search("背对|人墙|crowd_wall|堵|贴栏杆|栏杆前|前排看|挤到前排", p["note"]+p["facing"])] == [155,160]
    doc["events"][0]["when"] = dict(at_s=110)
    with pytest.raises(scenario.Problem, match="转身"):
        cases.compile_case(doc)


def test_question_cannot_change_tour_state():
    def intent(text):
        return scenario.parse(dict(sample(), events=[
            dict(id="q", kind="user_question", text=text, when=dict(at_s=10))]))

    for text in (" 「安静！」 ", "继续讲", "继续导览。", "结束导览", "停止导览", "开始导览10分钟",
                 "讲解缩短到5分钟", "改讲十分钟", "调整到 15 分钟", "导览时长改为20分钟"):
        obj = intent(text)  # Existing frozen intents remain readable.
        with pytest.raises(scenario.Problem, match="对应动作") as error:
            scenario.build(obj)
        assert error.value.data["code"] == "E_CONFLICT"
    for text in ("这排陶俑为什么安静地站着？", "导览还剩多久？", "可以改讲十分钟吗？"):
        route, _ = scenario.build(intent(text))
        assert route["events"][0]["text"] == text


def test_missing_photo_fails_before_node(tmp_path, monkeypatch):
    monkeypatch.setattr(cases, "geometry", lambda *_: pytest.fail("不应启动几何检查"))
    doc = sample()
    doc["events"][0]["photo_tag"] = "clear"
    for pack_id in (None, "missing"):
        doc["env"]["photo_pack"] = pack_id
        with pytest.raises(scenario.Problem) as error:
            cases.compile_case(doc, tmp_path)
        assert error.value.data["code"] == "E_ASSET"


def test_photo_warning_and_asset_pin(tmp_path):
    doc = sample()
    folder = make_pack(tmp_path / "photo_packs", zone_id="north")
    doc["env"].update(photo_pack="pit", lighting="dim")
    doc["events"][0]["photo_tag"] = "backlit"
    result = cases.compile_case(doc, tmp_path)
    assert "不受" in result["warnings"][0]
    cases.publish(result, tmp_path)
    (folder / "one.JPEG").write_bytes(b"changed")
    with pytest.raises(scenario.Problem) as err:
        cases.read_case(tmp_path, result["case_sha256"])
    assert err.value.data["code"] == "E_ASSET"


def test_frozen_batch_and_start(tmp_path):
    result = cases.compile_case(sample(), tmp_path)
    cases.publish(result, tmp_path)
    app = server.create_app(artifacts=tmp_path)
    batch, boot = app.state.batch, app.state.studio_boot_id
    route, key = result["route"], result["case_sha256"]
    item = dict(venue_id="pit1", route_id=route["route_id"], case_sha256=key)
    state = batch.validate(dict(items=[item]))
    assert "studio_boot_id" not in json.dumps(state)
    queued = state["items"][0]
    assert queued["planned_route_sha256"] == cases.digest(route)
    with pytest.raises(HTTPException):
        batch.validate(dict(items=[item], config={"voice": "female-shaonv"}))
    with pytest.raises(HTTPException):
        batch.validate(dict(items=[item, {"venue_id":"pit1","route_id":"sample_pit1"}]))
    env = result["case_manifest"]["env"]
    start = dict(item, studio_boot_id=boot, planned_route=route, config=env, autopilot=True, allow_software=False,
                 gl_renderer="GPU", pose=dict(x_m=274, y_m=36, yaw_deg=180, pitch_deg=-3,
                                             scene_version="pit1_s25", lighting="normal"),
                 **{k:env[k] for k in ("voice","noise","auto_capture","target","profile")})
    frozen = live_real.validate_case_start(start, tmp_path, boot)
    for bad in [dict(studio_boot_id="old"),dict(config=dict(env,density=.5)),dict(auto_capture=True),
                dict(pose=dict(start["pose"],lighting="legacy")),dict(planned_route=dict(route,title="x"))]:
        with pytest.raises(scenario.Problem):
            live_real.validate_case_start({**start, **bad}, tmp_path, boot)
    owner = batch.owner
    owner.reserve("batch")
    ticket = owner.issue("batch", "item", item["route_id"], key, cases.digest(route))
    with pytest.raises(ValueError):
        owner.claim(dict(ticket=ticket, route_id=item["route_id"]))
    start["ticket"] = owner.issue("batch", "item", item["route_id"], key, cases.digest(route))
    s = live_real.Session(None, start, batch.venues, None, owner, frozen=frozen)
    assert s.meta["scene_version"] == "pit1_s25" and s.meta["lighting"] == "normal"
    assert s.meta["gait_version"] == "auto_v1" and s.meta["route_started_at_s"] is None
    s.walk.progress(dict(phase="ROUTE",route_started_at_s=24.125))
    s.walk.progress(dict(takeover_at_s=50,visual_degraded=True))
    assert s.walk.fields["route_started_at_s"] == 24.125 and s.walk.fidelity["visual_degraded"]


@pytest.mark.anyio
async def test_resume_skips_corrupt_frozen_item(tmp_path, monkeypatch):
    monkeypatch.setattr(batch_module, "active_walk", lambda: False)
    batch = server.create_app(artifacts=tmp_path).state.batch
    items = []
    for seed in (1, 2, 3):
        result = cases.compile_case(dict(sample(), seed=seed), tmp_path)
        cases.publish(result, tmp_path)
        items.append(dict(venue_id="pit1", route_id=result["route"]["route_id"], case_sha256=result["case_sha256"]))
    batch.state = batch.validate(dict(items=items))
    batch.state["status"] = "paused"
    path = tmp_path / "sim_cases" / items[0]["case_sha256"] / "route.json"
    path.write_bytes(path.read_bytes()+b" ")
    batch.command = [sys.executable, "-c", """
import json, sys
spec = json.load(sys.stdin)
assert spec['ticket'] and spec['config']['case_sha256']
print(json.dumps(dict(phase='ROUTE')))
"""]
    started = []
    progress = batch.progress

    def publish_on_route(phase):
        progress(phase)
        if phase == "ROUTE":
            item = batch.current
            started.append(item["case_sha256"])
            batch.published(dict(batch_id=batch.state["batch_id"], batch_item_id=item["item_id"],
                                 completion="complete", end_reason="normal_closing"), item["item_id"])

    monkeypatch.setattr(batch, "progress", publish_on_route)
    batch.start("http://testserver", resume=True)
    await batch.task
    rows = json.loads(batch.state_path.read_bytes())["items"]
    assert [row["status"] for row in rows] == ["failed", "completed", "completed"]
    assert "冻结文件字节已改变" in rows[0]["error"]
    assert started == [item["case_sha256"] for item in items[1:]]


def test_farewell_publication(tmp_path):
    result = cases.compile_case(sample(), tmp_path)
    cases.publish(result, tmp_path)
    frozen = cases.read_case(tmp_path, result["case_sha256"])
    plan = frozen["route"]
    start = dict(autopilot=True, venue_id="pit1", route_id=plan["route_id"], planned_route=plan,
                 gl_renderer="GPU", config=frozen["env"], pose=plan["waypoints"][0])
    for status, reason in (("missed", "closing_missed"), ("played", "normal_closing"), (None, "normal_closing")):
        s = live_real.Session(None, start, lambda: {"pit1": scenario.PIT / "venue.json"}, None, frozen=frozen)
        s.path = tmp_path / s.id
        for folder in ("audio", "frames"):
            (s.path / folder).mkdir(parents=True)
        s.device = SimpleNamespace(wire=s.path / "wire.jsonl", history=[], pending=[], frame_requests={}, frame_downlinks=[])
        s.device.wire.touch()
        s.rows = [dict(t_s=0, pos=s.pos), dict(t_s=plan["duration_s"], pos=s.pos)]
        s.decisions = [dict(stage="activation", automatic=False, task_id="t1", at_s=1),
                       dict(stage="state", closing_status="missed"), dict(stage="state", ended=True, closing_status=status),
                       dict(stage="decision")]
        s.walk.phase, s.walk.reason = "SAVE", "normal_closing"
        key = s.publish(tmp_path)
        m = json.loads((tmp_path / key / "manifest.json").read_bytes())
        assert m["completion"] == "complete" and m.get("closing_status") == status
        assert m["end_reason"] == s.walk.reason == reason
        assert m["route"]["title"] == "自动测试 · " + plan["title"]
        assert m["compiler"] == "tour_sim.compile_scenario.v1"
    node("""
import assert from 'node:assert/strict'
import {closingMissed,buildExaminerSummary} from './hud_pip.js'
import {batchReason} from './batch.js'
const manifest={control_mode:'autopilot_background',completion:'complete',end_reason:'closing_missed'}
assert.equal(batchReason(manifest),'走完全程，但告别未完整确认')
assert.ok(closingMissed({manifest}))
manifest.end_reason='normal_closing'
const old={manifest,decisions:[{stage:'state',closing_status:'missed'},{stage:'decision'}]}
assert.ok(closingMissed(old))
assert.match(JSON.stringify(buildExaminerSummary(old)[0]),/告别未完整确认/)
old.decisions.push({stage:'state',closing_status:'played'})
assert.ok(!closingMissed(old))
""")


def test_batch_watch_persists_while_silent(tmp_path, monkeypatch):
    clock = SimpleNamespace(now=0)
    monkeypatch.setattr(batch_module, "time", SimpleNamespace(monotonic=lambda: clock.now))
    batch = batch_module.Batch(tmp_path, None, None, None)
    batch.started = batch.phase_at = 0
    batch.current = dict(phase="ROUTE", duration_s=300, elapsed_s=0, run_id=None)
    batch.state["items"] = [batch.current]

    async def readline():
        if clock.now == 10:
            return b""
        clock.now += 5
        raise TimeoutError

    batch.proc = SimpleNamespace(stdout=SimpleNamespace(readline=readline))
    assert asyncio.run(batch.watch()) == "runner_exit"
    assert json.loads(batch.state_path.read_bytes())["items"][0]["elapsed_s"] == 10


def test_fixed_visitors_keep_clear_on_both_sides():
    node("""
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {crowds} from './scene_builder.js'
const venue=JSON.parse(readFileSync(0,'utf8'))
for(let i=0;i<32;i++){
  const x_m=100+i*.25,y_m=2.5
  const view=yaw_deg=>crowds(venue,{x_m,y_m,yaw_deg,crowd_density:.8},5,[],null,
    {version:'pit1_s25',seed:4613}).dots
  const dots=view(0)
  assert.ok(dots.length>0)
  assert.deepEqual(view(180),dots)
  assert.ok(dots.every(([x,y])=>Math.hypot(x-x_m,y-y_m)>=.55))
}
""", json.loads((scenario.PIT / "venue.json").read_bytes()))


def test_replay_clock_and_comparison():
    node("""
import assert from 'node:assert/strict'
import {replayScene,routeClock,reconcile} from './replay.js'
import {differences,compareRuns} from './diff.js'
import {autopilot} from './autopilot.js'
import {readFileSync} from 'node:fs'
const config=JSON.parse(readFileSync(0,'utf8'))
const old={evidence:'real_agent',planned_route_sha256:'a',control_mode:'autopilot_foreground',completion:'complete',
  config,initial_auto_capture:false,venue_id:'pit1',vlm_domain:'3d_render_no_ref'}
const m={...old,case_sha256:'b',scene_version:'pit1_s25',lighting:'dim',route_started_at_s:22.5,event_ledger:[]}
const diff=(a,b)=>differences({manifest:a},{manifest:b})
assert.deepEqual(diff(old,old),[])
assert.ok(diff(m,{...m,event_ledger:undefined}).includes('冻结事件回执缺失'))
assert.deepEqual(diff(m,m),[])
const comparison=compareRuns({manifest:{...m,end_reason:'normal_closing'}},
  {manifest:{...m,end_reason:'normal_closing'},decisions:[{stage:'state',closing_status:'missed'}]})
const farewell=comparison.rows.find(r=>r.label==='收尾告别')
assert.equal(farewell.baseline,'正常')
assert.equal(farewell.value,'未完整确认')
assert.deepEqual(diff(m,{...m,lighting:'bright'}),['光照不同'])
assert.equal(replayScene({...m,takeover_at_s:35},5),'pit1_s25')
assert.equal(replayScene({...m,takeover_at_s:35},40),'pit1_s25')
assert.equal(replayScene({...m,case_sha256:null,takeover_at_s:35},5),undefined)
assert.equal(routeClock(120,null),0)
assert.equal(routeClock(10,22.5),0)
assert.equal(routeClock(142.75,22.5),120.25)
m.planned_route={events:[{t_s:120},{t_s:120},{t_s:180}]}
m.event_ledger=[{index:1,actual_s:120.25,status:'executed'}]
assert.deepEqual(reconcile({manifest:m}).map(r=>r.at),[142.5,142.75,202.5])
let now=0,reason
const pilot=autopilot({route:{events:[],waypoints:[{}],duration_s:100},config:{scene_version:'pit1_s25',natural_head:false},
  path:{inbound:[{},{}]},player:{},step:()=>{},read:()=>({online:true}),progress:()=>{},stop:r=>reason=r,now:()=>now})
now=1;pilot.advance();now=56;pilot.advance()
assert.equal(reason,'ready_timeout')
""", dict(sample()["env"], density=None, commandless_start=False))



def test_open_route_live_start_wire(tmp_path):
    """Serve the real page in memory. Stop at the outgoing WS start, without a live backend."""
    from playwright.async_api import async_playwright

    raw = sample()
    raw["env"].update(lighting="dim", auto_capture=False, noise="hall")
    result = cases.compile_case(raw, tmp_path)
    cases.publish(result, tmp_path)
    app = server.create_app(artifacts=tmp_path)
    plan = deepcopy(result["route"])
    plan.update(route_id="wire_check", title="中文跨语言往返")
    plan["waypoints"][0].update(x_m=244.0, pitch_deg=-0.0)

    async def browser_check():
        async with async_playwright() as pw, httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://localhost"
        ) as client:
            gl_args = ["--enable-webgl", "--ignore-gpu-blocklist"]
            if sys.platform.startswith("linux"):
                gl_args.extend(["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
            try:
                browser = await pw.chromium.launch(headless=True, args=gl_args)
            except Exception:
                browser = await pw.chromium.launch(channel="chrome", headless=True, args=gl_args)
            page = await browser.new_page(viewport={"width": 1200, "height": 800})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            wire = asyncio.Queue()

            async def local(route):
                url = urlsplit(route.request.url)
                if url.hostname != "localhost" or route.request.method != "GET":
                    await route.abort()
                    return
                response = await client.get(url.path+"?"+url.query)
                headers = {k: v for k, v in response.headers.items() if k.startswith(("content-type","x-studio"))}
                await route.fulfill(status=response.status_code, body=response.content, headers=headers)

            await page.route("**/*", local)
            await page.route_web_socket("**/*", lambda ws: ws.on_message(lambda m: wire.put_nowait(json.loads(m))))
            await page.goto("http://localhost/#look=legacy&light=bright")
            await page.wait_for_function("!!window.__toursimStartAutopilot && !document.body.inert")
            await page.dispatch_event("#openSetup", "click")
            await page.select_option("#caseChoice", "case:"+result["case_sha256"])
            await page.wait_for_selector("#casePreview", state="visible")
            assert await page.locator("#lighting").is_disabled()
            assert await page.input_value("#lighting") == "dim"
            await page.dispatch_event("#caseView", "click")
            await page.wait_for_function("document.querySelector('#world').dataset.light==='dim'")
            assert await page.get_attribute("#world", "data-look") == "pit1_s25"
            assert await page.is_visible("#runCase") and not await page.is_visible("#liveStart")
            await page.dispatch_event("#leaveCase", "click")
            # Ordinary routes permit arbitrary valid numeric coordinates including signed zero.
            await page.evaluate("""route=>{window.__toursimStartAutopilot({route,allow_software:true,
                approach_from_east:false,natural_head:false})}""", plan)
            try:
                start = await asyncio.wait_for(wire.get(), 20)
            except TimeoutError:
                pytest.fail(str(errors)+await page.inner_text("#notice"))
            assert not errors
            await browser.close()
            return start

    start = asyncio.run(browser_check())
    assert start["type"] == "start" and start["planned_route"]["venue_id"] == plan["venue_id"]
    evidence = autopilot.WalkEvidence(start, autopilot.WalkOwnership())
    assert evidence.fields["planned_route_sha256"] == cases.digest(start["planned_route"])



def test_actions_and_west_detour(tmp_path):
    doc = sample()
    doc.update(guide_minutes=5, duration_s=1200, stops=[
        dict(id=p, point=p, hold_s="rest" if p == "west" else 40 if p == "east" else 10)
        for p in ("east", "column", "ridge", "north161", "north182", "earth61",
                  "south105", "repair", "exit", "west")])
    doc["stops"][-1]["pace"] = "fast"
    doc["events"] = [
        dict(id="a", kind="user_command", text="安静", when={"at_s": 1}),
        dict(id="b", kind="user_command", text="继续讲", when={"at_s": 4}),
        dict(id="c", kind="photo_capture", when={"at_s": 9}),
        dict(id="d", kind="unworn", duration_s=2, when={"at_s": 11}),
        dict(id="e", kind="background", duration_s=2, when={"at_s": 15}),
        dict(id="f", kind="ambient_bleed", fragment_id="b1", when={"at_s": 19}),
        dict(id="g", kind="user_stop_tap", when={"at_s": 24}),
        dict(id="h", kind="remaining_time", when={"at_s": 27})]
    result = cases.compile_case(doc, tmp_path)
    route = result["route"]
    server.Route.model_validate(route)
    assert result["warnings"] and "1.5" in result["warnings"][0]
    assert route["events"][-2]["kind"] == "detour_outside"
    assert route["events"][-1]["text"] == "继续导览"
    assert route["events"][-1]["t_s"] == route["waypoints"][-2]["t_s"]+23
    doc["events"][1]["text"] = "继续导览"
    resumed, _ = scenario.build(scenario.parse(doc))
    assert [e["t_s"] for e in resumed["events"] if e.get("text") == "继续导览"] == [4, route["events"][-1]["t_s"]]
    with pytest.raises(scenario.Problem, match="续讲秒"):
        scenario.build(scenario.parse(dict(doc, events=doc["events"][1:])))
    for event in [*doc["events"], *sample()["events"]]:
        with pytest.raises(scenario.Problem):
            scenario.parse(dict(sample(), events=[dict(event, arbitrary=True)]))
