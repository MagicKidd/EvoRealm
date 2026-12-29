"""V1 frozen route timing, sensor triggers and catalog isolation. No Agent connection."""
import json
from pathlib import Path

import httpx
import pytest

from evorealm import cases, scenario
from evorealm.pit1_catalog_proxy import CatalogProxy
from evorealm.schemas import RouteSpec, Trajectory, case_route
from evorealm.studio.autopilot import WalkEvidence, WalkOwnership

PIT1_VENUE = Path("src/evorealm/venues/pit1")


def sample():
    skill = Path(".agents/skills/evorealm-scenario-authoring/SKILL.md").read_text()
    doc = json.loads(skill.split("```json")[1].split("```")[0])
    doc["env"].update(target="demo", profile="glasses_v1_digital_twin", entry_mode="mid_visit_wear", commandless_start=True)
    del doc["env"]["approach_from_east"], doc["env"]["auto_capture"]
    doc.update(duration_s=420, guide_minutes=None, stops=[dict(id="start", point="east", hold_s="rest")], events=[])
    return doc


def test_twin_triggers_roundtrip(tmp_path):
    doc = sample()
    doc["events"] = [
        dict(id="ask", kind="user_question", text="为什么站成一列？", with_photo=True,
             when=dict(on_get_frame=1, offset_ms=300)),
        dict(id="off", kind="wear_toggle", wearing=False, when=dict(on_get_frame=2, offset_ms=100)),
        dict(id="on", kind="wear_toggle", wearing=True, when=dict(on_get_frame=2, offset_ms=2600)),
        dict(id="clash", kind="stray_hall_beacon", when=dict(after_speech_s=25)),
        dict(id="change", kind="user_command", text="我只剩3分钟了", when=dict(on_speech_end=1, offset_s=2)),
        dict(id="shot", kind="photo_capture", when=dict(tour_remaining_window_s=[12, 15])),
        dict(id="drop", kind="network_disconnect", duration_s=8, when=dict(at_s=120)),
        dict(id="gps", kind="gps_stale_replay", when=dict(at_s=124)),
    ]
    result = cases.compile_case(doc, tmp_path)
    cases.publish(result, tmp_path)
    frozen = cases.read_case(tmp_path, result["case_sha256"])
    env, route = frozen["env"], frozen["route"]
    assert not env["auto_capture"] and not env["wait_for_end"] and not env["approach_from_east"]
    assert [e["kind"] for e in route["events"][:2]] == ["network_disconnect", "gps_stale_replay"]
    assert [e["when"] for e in route["events"][2:]] == [e["when"] for e in doc["events"][:6]]
    assert len(route["events"]) == len(doc["events"])
    doc["env"]["wait_for_end"] = True
    assert cases.compile_case(doc, tmp_path)["case_sha256"] != result["case_sha256"]


def test_sidestep_and_half_second_stops(tmp_path):
    doc = sample()
    doc["stops"] = [dict(id="start", point="column", hold_s=5)]
    doc["stops"] += [dict(id=f"case{i}", point="column", offset_m=-6*i, gaze_offset_deg=-90, hold_s=3.5)
                     for i in range(1, 5)]
    doc["stops"] += [dict(id="look", point="column", offset_m=-42, gaze_offset_deg=-55, hold_s=38),
                     dict(id="end", point="column", offset_m=-47.4, hold_s="rest")]
    doc["events"] = [dict(id="test", kind="stray_hall_beacon", when=dict(stop="case2", offset_s=1))]
    result = cases.compile_case(doc, tmp_path)
    cases.publish(result, tmp_path)
    route = cases.read_case(tmp_path, result["case_sha256"])["route"]
    plan = case_route(route)
    assert plan.events[0].t_s == 19.5
    assert [p.t_s for p in plan.waypoints[:10]] == [0, 5, 10, 13.5, 18.5, 22, 27, 30.5, 35.5, 39]
    assert [p.yaw_deg for p in plan.waypoints[:9]] == [90]*9
    start, finish = plan.waypoints[10:12]
    assert start.x_m-finish.x_m == 18 and finish.t_s-start.t_s == 15
    assert Trajectory(plan)(start.t_s+8)["yaw_deg"] == 125
    assert plan.waypoints[-1].x_m == pytest.approx(finish.x_m-5.4)
    walk = WalkEvidence(dict(autopilot=True, target="demo", planned_route=route, gl_renderer="GPU",
                             venue_id="pit1", route_id=route["route_id"]), WalkOwnership())
    assert walk.ledger[0]["planned_s"] == 19.5
    with pytest.raises(ValueError):
        RouteSpec.model_validate(route)  # Offline integer clocks are unchanged.


def test_command_boundaries():
    doc = sample()
    def command(text, t):
        return dict(id=f"cmd{t}", kind="user_command", when=dict(at_s=t), text=text)
    words = ["改成5分钟", "缩短到3分钟", "我只剩3分钟了", "延长到15分钟", "简短点", "后面讲详细点"]
    doc["events"] = [command(w, i*10) for i, w in enumerate(words)]
    route, _ = scenario.build(scenario.parse(doc))
    assert [e["text"] for e in route["events"]] == words
    doc["events"] = [command("安静", 1), command("简短点", 3)]
    with pytest.raises(scenario.Problem, match="缺少恢复"):
        scenario.build(scenario.parse(doc))
    doc["events"].append(command("继续讲", 4))
    scenario.build(scenario.parse(doc))
    for item in (dict(on_get_frame=0), dict(on_get_frame=1, offset_ms=-1),
                 dict(tour_remaining_window_s=[4, 1]), dict(after_speech_s=2, at_s=1)):
        with pytest.raises(scenario.Problem):
            scenario.parse(dict(doc, events=[dict(command("简短点", 1), when=item)]))


@pytest.mark.anyio
async def test_single_window_stray_catalog(tmp_path):
    proxy = CatalogProxy("unit", tmp_path, PIT1_VENUE / "script.json", PIT1_VENUE / "platform_catalog_map.json", digital_twin=True,
                         dense_beacons=True)
    async with proxy.client, httpx.AsyncClient(transport=httpx.ASGITransport(app=proxy), base_url="http://local") as c:
        async def lookup(sn):
            return (await c.get("/nav/bluetooth/location", params=dict(deploymentId="pit1", bluetoothSn=sn))).json()["data"]
        assert (await lookup("6590"))["hall"] == dict(nodeId="pit2", name="兵马俑二号坑")
        assert (await lookup("590"))["hall"]["nodeId"] == "pit1"
        assert await lookup("999") is None
    rows = list(map(json.loads, proxy.path.read_text().splitlines()))
    assert [r["bluetoothSn"] for r in rows if r.get("injection") == "stray_hall_beacon"] == ["6590"]
