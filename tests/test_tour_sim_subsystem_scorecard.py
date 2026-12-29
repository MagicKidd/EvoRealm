"""Unit tests for the 4 additive pure-subsystem scenarios and 3-column scorecard."""
import json
from pathlib import Path

from evorealm import compile_scenario, subsystem_scorecard as sc

ROOT = Path(__file__).resolve().parents[1]
SUBSYS_DIR = ROOT / "src/evorealm/examples/scenarios/subsystem"
EXPECTED = {
    "subsys_1_pure_walk_pacing": 460,
    "subsys_2_control_fulfillment": 480,
    "subsys_3_interrupt_quiet_resume": 490,
    "subsys_4_yield_and_etiquette": 470,
}


def test_subsystem_scenarios_compile_cleanly():
    assert {p.stem for p in SUBSYS_DIR.glob("subsys_*.json")} == set(EXPECTED)
    assert (SUBSYS_DIR / "subsystem_blind_rubric.md").is_file()
    for name, seconds in EXPECTED.items():
        source = SUBSYS_DIR / f"{name}.json"
        raw = json.loads(source.read_bytes())
        assert raw["env"]["target"] == "demo"
        assert raw["env"]["photo_pack"] is None
        res = compile_scenario.main(["check", "--input", str(source), "--json"])
        assert res["ok"] is True and res["warnings"] == []
        assert res["route"]["duration_s"] == seconds


def _write_jsonl(path, items):
    path.write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in items), encoding="utf-8")


def test_three_column_handoff_scoring(tmp_path):
    run_dir = tmp_path / "sim_runs" / "subsys_unit_run"
    run_dir.mkdir(parents=True)
    manifest = dict(
        offset_ms=0, duration_s=300, track="demo", evidence="real_agent", case_sha256="a" * 64,
        route_title="unit", completion="complete", end_reason="observation_complete",
        planned_route=dict(events=[dict(kind="ambient_bleed", t_s=100)], stops=[]),
        event_ledger=[dict(index=0, kind="ambient_bleed", status="executed")],
        playback=[
            dict(messageId="m1", playing_at_ms=5000, ended_at_ms=15000, actual_audio_s=10.0,
                 reply=dict(phase="finished"), expert="tour"),
            dict(messageId="m2", requestId="r_rem", playing_at_ms=62000, ended_at_ms=65000, actual_audio_s=3.0,
                 reply=dict(phase="finished"), expert="control", speech_source="control"),
            dict(messageId="m3", playing_at_ms=150000, ended_at_ms=170000, actual_audio_s=20.0,
                 reply=dict(phase="finished"), expert="tour"),
        ],
    )
    (run_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    _write_jsonl(run_dir / "wire_real.jsonl", [
        dict(direction="down", ms=4800, frame=dict(type="presentation.command", messageId="m1",
             payload=dict(text="欢迎来到兵马俑一号坑。", responseMeta=dict(expert="tour")))),
        dict(direction="up", ms=40000, frame=dict(type="user.event",
             payload=dict(text="先别主动说了", requestId="r_q", origin="user"))),
        dict(direction="up", ms=60000, frame=dict(type="user.event",
             payload=dict(text="导览还剩多久？", requestId="r_rem", origin="user"))),
        dict(direction="down", ms=61800, frame=dict(type="presentation.command", messageId="m2",
             payload=dict(requestId="r_rem", text="导览还剩约38分钟。", responseMeta=dict(expert="control")))),
        dict(direction="up", ms=90000, frame=dict(type="user.event",
             payload=dict(text="可以主动说话了", requestId="r_uq", origin="user"))),
        dict(direction="up", ms=100000, frame=dict(type="user.event",
             payload=dict(text="这个就是那个将军俑吧", requestId="r_by", origin="bystander"))),
        dict(direction="down", ms=149800, frame=dict(type="presentation.command", messageId="m3",
             payload=dict(text="咱们接着看北廊。", responseMeta=dict(expert="tour")))),
    ])
    _write_jsonl(run_dir / "decisions.jsonl", [
        dict(at_s=5.0, stage="state", commission_s=2400.0, paused=False, adjustments_count=0),
    ])
    _write_jsonl(run_dir / "agent.jsonl", [])
    _write_jsonl(run_dir / "trace.jsonl", [])
    result = sc.score_run("subsys_unit_run", runs_dir=tmp_path / "sim_runs", subsystem_blind=6.5, whole_blind=5.8)
    col2 = result["column_2_host_subsystem_handoff"]
    assert col2["handoff_rate_pct"] == 100.0
    assert col2["passed"] == col2["total"] >= 5
    assert result["column_1_subsystem_blind"] == 6.5
    assert result["column_3_whole_system_blind"] == 5.8
