"""Offline public kit, security boundaries & cleanroom contracts for EvoRealm. Zero API keys required."""

from __future__ import annotations

import asyncio
from functools import partial
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import wave

import httpx
from PIL import Image
import pytest
import yaml

from evorealm import bootstrap_examples as bootstrap, cases, cli, compile_scenario
from evorealm import export_blind_transcript as blind, live_actor_cli as actor
from evorealm.studio import server

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / "src" / "evorealm"
LIVE = "live_walk_5min_east_north"
EXAMPLES = {
    LIVE: 300,
    "live_walk_11min_five_zones": 690,
    "live_walk_50min_full_hall": 3000,
    "exam_quickstart_multi_turn": 435,
    "exam_stage4_dual_route_and_ledger": 465,
    "exam_50min_endurance": 3000,
    "subsys_1_pure_walk_pacing": 460,
    "subsys_2_control_fulfillment": 480,
    "subsys_3_interrupt_quiet_resume": 490,
    "subsys_4_yield_and_etiquette": 470,
}

# Zero-self-disclosure SHA-256 prefix set (first 16 hex chars of lowercased internal token SHA-256)
BLOCKED_TOKEN_HASHES = {
    "052d3c7b4d877968",
    "0f6b34d157903dd5",
    "33395b47e20e80d5",
    "3914ad72361c84c5",
    "50c8d5f8eaa3818c",
    "652b64d930111686",
    "7090cad10a6ae98c",
    "87cd3a8b06af2bdc",
    "90d585377de24023",
    "91204968688d8bcf",
    "9122e9efe32986a7",
    "a53397279d7536e3",
    "a9070c6ae0708bfb",
    "a9678efade4f3e21",
    "f56a693d322c4b3e",
}


def test_bootstrap_in_empty_clone(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("EVOREALM_RUNS_DIR", str(tmp_path / "sim_runs"))
    monkeypatch.setattr(cases, "ROOT", tmp_path)
    bootstrap.main(["--verify"])
    printed = capsys.readouterr().out
    assert len(cases.catalog(tmp_path)) == len(EXAMPLES)
    paths = {p.stem: p for p in bootstrap.bundled_scenario_paths()}
    assert paths.keys() == EXAMPLES.keys()
    for name, seconds in EXAMPLES.items():
        source = paths[name]
        raw = json.loads(source.read_bytes())
        assert raw["env"]["photo_pack"] is None
        assert raw["env"]["target"] == "demo"
        result = compile_scenario.main(["check", "--input", str(source), "--json"])
        assert result["ok"] and not result["warnings"]
        key = result["case_sha256"]
        assert key in printed and f"{key[:10]}  {name}" in printed
        case = compile_scenario.main(["verify", "--case", key])
        route = case["route"]
        assert route["duration_s"] == seconds
        assert bool(route["events"]) == (not name.startswith("live_walk_"))
    actor.main(["list-cases"])
    listed = json.loads(capsys.readouterr().out)
    assert len(listed["local"]) == len(EXAMPLES)
    assert set(listed["examples"]) == EXAMPLES.keys()


def test_cli_compile_json_errors_and_replay_log(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(cases, "ROOT", tmp_path)
    sample_file = bootstrap.EXAMPLES / f"{LIVE}.json"
    rc = cli.main(["compile", "check", "--input", str(sample_file), "--json"])
    out = capsys.readouterr().out
    assert rc == 0 and json.loads(out)["ok"] is True

    bad_file = tmp_path / "bad.json"
    bad_file.write_text('{"venue_id": "unknown_world"}', encoding="utf-8")
    rc_bad = cli.main(["compile", "check", "--input", str(bad_file), "--json"])
    err_json = json.loads(capsys.readouterr().out)
    assert rc_bad == 2 and err_json["ok"] is False and err_json["code"] == "E_SCHEMA"


def test_actor_local_http_and_flexible_flags(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("EVOREALM_RUNS_DIR", str(tmp_path / "sim_runs"))
    monkeypatch.setattr(cases, "ROOT", tmp_path)
    bootstrap.main(["--verify"])
    capsys.readouterr()

    requests = []
    bodies = []
    jpeg = b"\xff\xd8jpeg\xff\xd9"

    def handler(req):
        assert req.headers["origin"] == "http://127.0.0.1:9898"
        requests.append((req.method, req.url.path))
        if req.url.path == "/api/studio/cases":
            return httpx.Response(200, json=dict(items=cases.catalog(tmp_path)))
        if req.url.path == actor.BATCH:
            body = json.loads(req.content)
            bodies.append(body)
            return httpx.Response(200, json={"live": body["allow_live_inject"], "config": body.get("config", {})})
        if req.url.path == actor.ACTIVE:
            return httpx.Response(
                200,
                json=dict(
                    active=True,
                    pose=dict(yaw_deg=123),
                    silence_s=3,
                    speaking=dict(
                        is_playing=True,
                        played_s=2.0,
                        text="Welcome to the East Overlook where three vanguard infantry ranks guard thirty-eight battle columns.",
                    ),
                    recent_speeches=[],
                    injected_actions=[dict(inject_id="i")],
                ),
            )
        if req.url.path.endswith("frame.jpg"):
            return httpx.Response(200, content=jpeg)
        return httpx.Response(200, json=dict(status="queued", inject_id="i"))

    monkeypatch.setattr(httpx, "Client", partial(httpx.Client, transport=httpx.MockTransport(handler)))

    def run_actor(*args):
        actor.main(["--runs-dir", str(tmp_path / "sim_runs"), *args])
        out, err = capsys.readouterr()
        return json.loads(out), err

    res, _ = run_actor(
        "start",
        "--port",
        "9898",
        "--case-key",
        "subsys_1_pure_walk_pacing",
        "--agent-ws",
        "ws://127.0.0.1:8790/ws",
    )
    assert res["live"] is True
    assert res["config"] == {"target": "custom_ws", "agent_ws": "ws://127.0.0.1:8790/ws"}

    frame = tmp_path / "now.jpg"
    snap, _ = run_actor("observe", "--port", "9898", "--heard-only", "--save-frame", str(frame))
    assert snap["pose"]["yaw_deg"] == 123 and frame.read_bytes() == jpeg
    # English natural speech-rate proportional truncation (~2s out of ~8s -> > 15 chars, not 10 chars)
    assert len(snap["speaking"]["text"]) > 20 and "……" in snap["speaking"]["text"]


def test_wav_duration_probe_and_byok_security_guards(tmp_path):
    wav_path = tmp_path / "sample.wav"
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(8000)
        wf.writeframes(b"\x00\x00" * 16000)
    assert blind.probe_audio_duration(wav_path) == pytest.approx(2.0, abs=0.01)
    text = "Welcome to Gallery One where the celadon jar vitrine demonstrates reduced-kiln glazing."
    sliced = blind.heard_text(tmp_path, dict(text=text, played=1.0, phase="interrupted", record=dict(audio="sample.wav")))
    assert "按已存音频 2.0 秒比例估算" in sliced

    # Verify BYOK agent SSRF & cross-origin protections
    spec = importlib.util.spec_from_file_location("byok_openai_agent", ROOT / "examples/agents/byok_openai_agent.py")
    byok = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(byok)
    for blocked_url in (
        "https://169.254.169.254/latest/meta-data/",
        "http://127.0.0.1.evil.tld/api/studio/local-frames/a.jpg",
        "http://127.0.0.1@evil.tld/api/studio/local-frames/a.jpg",
        "http://127.0.0.1:8780/api/studio/live/active/frame.jpg?live=1",
        "http://127.0.0.1:8780/api/studio/local-frames/../live/active/frame.jpg?live=1",
        "http://127.0.0.1:8780/api/studio/local-frames/%2e%2e/live/active/frame.jpg",
        "http://127.0.0.1:8780/api/studio/local-frames/a.jpg?leak=1",
    ):
        assert asyncio.run(byok.fetch_image_b64(blocked_url)) is None


def test_server_blocks_cross_origin_browser_posts(tmp_path):
    app = server.create_app(artifacts=tmp_path, offline=True)

    async def probe():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1") as client:
            evil_upload = await client.post(
                "/api/virtual-camera/upload",
                headers={"Origin": "https://evil.example", "Content-Type": "application/json"},
                content=b'{"frames":[]}',
            )
            text_plain = await client.post(
                "/api/virtual-camera/upload",
                headers={"Content-Type": "text/plain"},
                content=b'{"frames":[]}',
            )
            return evil_upload.status_code, text_plain.status_code

    assert asyncio.run(probe()) == (403, 415)


def test_discoverable_portable_skills_and_zero_leaks():
    skills = {"evorealm-stylized-3d-map", "evorealm-self-evolution", "evorealm-scenario-authoring"}
    check = [
        ROOT / "README.md",
        ROOT / "README.zh-CN.md",
        KIT / "STYLIZED_3D_MAP_GUIDE.md",
        KIT / "examples/scenarios/README.md",
    ]
    for root, entry in ((".agents", "AGENTS.md"), (".claude", "CLAUDE.md")):
        check.append(ROOT / entry)
        assert {p.name for p in (ROOT / root / "skills").glob("*")} == skills
        for name in skills:
            home = ROOT / root / "skills" / name
            files = {p.relative_to(home): p.read_bytes() for p in home.rglob("*") if p.is_file()}
            assert files == {
                p.relative_to(ROOT / ".agents/skills" / name): p.read_bytes()
                for p in (ROOT / ".agents/skills" / name).rglob("*")
                if p.is_file()
            }
            skill = home / "SKILL.md"
            header = yaml.safe_load(skill.read_text().split("---", 2)[1])
            assert header["name"] == name and header["description"]
            assert name in (ROOT / entry).read_text()
            check.extend(home.rglob("*.md"))
            if name.endswith("3d-map"):
                assert len(list((home / "references/images").glob("*.jpg"))) == 6

    for path in check:
        for link in re.findall(r"\]\(([^)]+)\)", path.read_text()):
            if not link.startswith(("http:", "https:", "#", "mailto:")):
                target_file = path.parent / link.split("#")[0]
                if not target_file.name.endswith(".gif"):
                    assert target_file.exists(), (path, link)

    assert not (KIT / "studio/web/assets/arcui").exists(), "Proprietary binary sprite folder must not exist"

    generic_pat = re.compile(
        r"(/[U]sers/[A-Za-z0-9_-]+|/[h]ome/(?!runner\b)[A-Za-z0-9_-]+|/[o]pt/[a]naconda|\.[n]osync\b|"
        r"[s]k-[A-Za-z0-9]{20,}|[A]KIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*[P]RIVATE KEY-----)"
    )
    meta_pat = re.compile(r"(?i)(After [E]ffects|Photo[s]hop|x[N]ormal|Sub[s]tance)")
    token_re = re.compile(r"[A-Za-z0-9_.-]{4,64}")
    subtoken_re = re.compile(r"[A-Za-z0-9]{4,64}")
    skip_dirs = {".git", ".venv", "venv", "__pycache__", ".pytest_cache", ".ruff_cache", "logs", "artifacts", "sim_runs", "sim_cases"}
    venv_roots = {cfg.parent for cfg in ROOT.rglob("pyvenv.cfg")}
    text_exts = {".py", ".js", ".mjs", ".json", ".jsonl", ".md", ".html", ".css", ".toml", ".yml", ".yaml", ".example", ".txt", ".sh"}
    img_exts = {".jpg", ".jpeg", ".png", ".webp"}

    def extract_tokens(blob: str) -> set[str]:
        cands = set(token_re.findall(blob)) | set(subtoken_re.findall(blob))
        for w in list(cands):
            if "_" in w or "-" in w or "." in w:
                cands.update(seg for seg in re.split(r"[._-]+", w) if len(seg) >= 4)
        return cands

    leaks = []
    for p in sorted(ROOT.rglob("*")):
        if not p.is_file():
            continue
        if any(part in skip_dirs for part in p.parts) or any(p.is_relative_to(v) for v in venv_roots):
            continue
        suffix = p.suffix.lower()
        if suffix in text_exts or p.name.startswith(".env"):
            text = p.read_text(encoding="utf-8", errors="ignore")
            if m := generic_pat.search(text):
                leaks.append(f"{p.relative_to(ROOT)} -> pattern {m.group(0)}")
            for tok in extract_tokens(text):
                h = hashlib.sha256(tok.lower().encode("utf-8")).hexdigest()[:16]
                if h in BLOCKED_TOKEN_HASHES:
                    leaks.append(f"{p.relative_to(ROOT)} -> blocked token digest {h}")
        elif suffix == ".hdr":
            hdr_head = p.read_bytes()[:512].decode("latin1", errors="ignore")
            if meta_pat.search(hdr_head) or generic_pat.search(hdr_head):
                leaks.append(f"{p.relative_to(ROOT)} -> HDR header metadata leak")
        elif suffix in img_exts:
            with Image.open(p) as im:
                meta_blob = " ".join(
                    f"{k}={v}"
                    for k, v in (im.info or {}).items()
                    if k not in ("jfif", "jfif_version", "jfif_unit", "jfif_density", "dpi", "icc_profile")
                )
                exif = im.getexif()
                if exif:
                    meta_blob += " " + " ".join(str(v) for v in exif.values())
            if meta_pat.search(meta_blob) or generic_pat.search(meta_blob):
                leaks.append(f"{p.relative_to(ROOT)} -> image metadata leak: {meta_blob[:100]}")
            for tok in extract_tokens(meta_blob):
                if hashlib.sha256(tok.lower().encode("utf-8")).hexdigest()[:16] in BLOCKED_TOKEN_HASHES:
                    leaks.append(f"{p.relative_to(ROOT)} -> blocked image metadata token")

    assert not leaks, "Cleanroom forbidden tokens or metadata detected:\n" + "\n".join(leaks[:20])


def test_studio_i18n_complete_bilingual_coverage():
    i18n_js = (KIT / "studio/web/i18n.js").as_posix()
    script = f"""
    import {{ trUi }} from {json.dumps(i18n_js)};
    const zhSamples = [
      '兵马俑一号坑', '旧金山亚洲艺术博物馆（模拟展厅）', '东端高台', '北侧廊道', '修复区',
      '陶器厅', '织物厅', '书画厅', '人墙、堵停与折返补拍', '问答慢', '纯调节确认慢',
      '打断后复读或跳段', '异常冷场', '提前讲完', '现场图漏用', '暂离误终结', '停稳识别与导览冲突',
      '01:00 · 黄 · 走停转化滞后 · 归属：原回放记录', '正在讲解导览内容', '首个馆内信标 00:00 · 开团 00:00'
    ];
    for (const s of zhSamples) {{
      const out = trUi(s, 'en');
      if (/[\\u4e00-\\u9fff]/.test(out)) {{
        console.error('CJK leaked in EN:', s, '->', out);
        process.exit(1);
      }}
    }}
    const enSamples = [
      'STOPPED', 'current', 'Built-in Demo Agent (Zero-Key · EN/中文)',
      'Speaking spatial narration', 'On-demand · Delivered 0.2s', 'Cut Link'
    ];
    for (const s of enSamples) {{
      const out = trUi(s, 'zh');
      if (!/[\\u4e00-\\u9fff]/.test(out)) {{
        console.error('Untranslated EN in ZH:', s, '->', out);
        process.exit(1);
      }}
    }}
    """
    res = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=False)
    assert res.returncode == 0, res.stderr
