"""Observe a local Studio walk or send one action. Only start/inject send POST requests."""
import argparse
import json
import os
from pathlib import Path
import sys

import httpx
from pydantic import TypeAdapter

from . import cases
from .bootstrap_examples import bundled_scenario_paths, publish_example
from .studio.live_inject import Injection
from .tts_minimax import estimate_speech_seconds

KINDS = dict(
    ask="user_question",
    cmd="user_command",
    stop="user_stop_tap",
    photo_capture="photo_capture",
    wear="wear_toggle",
    ambient_bleed="ambient_bleed",
    network_disconnect="network_disconnect",
    stray_hall_beacon="stray_hall_beacon",
    gps_stale_replay="gps_stale_replay",
    pause="pause_here",
    look="turn_head",
    pace="pace_scale",
    crowd="crowd_burst",
)
ACTIVE = "/api/studio/live/active"
BATCH = "/api/studio/batch"


def resolve_case(key, root):
    examples = {p.stem: p for p in bundled_scenario_paths()}
    if key in examples:
        case = publish_example(examples[key], root)
    else:
        matches = [r for r in cases.catalog(root) if key in (r["case_sha256"], r["short_code"], r["route_id"])]
        if len(matches) != 1:
            raise ValueError("案例不存在或短码不唯一，请用 list-cases 核对后指定完整摘要")
        case = cases.read_case(root, matches[0]["case_sha256"])
    route = case["route"]
    return dict(venue_id=route["venue_id"], route_id=route["route_id"], case_sha256=case["case_sha256"])


def _estimate_heard_chars(text: str, played_s: float) -> int:
    total_s = max(0.8, estimate_speech_seconds(text, max_s=None))
    ratio = min(1.0, max(0.0, played_s / total_s))
    return max(1, int(round(len(text) * ratio)))


def injection(args):
    payload = {
        key: value
        for key, value in vars(args).items()
        if key not in ("command", "port", "runs_dir", "target", "agent_ws") and value is not None
    }
    payload["kind"] = KINDS[args.kind]
    return TypeAdapter(Injection).validate_python(payload).model_dump(exclude_unset=True)


def request(client, path, body=None):
    response = client.get(path) if body is None else client.post(path, json=body)
    if not response.is_success:
        raise ValueError(f"HTTP {response.status_code} {path}: {response.text[:500]}")
    if path.endswith("live=1"):
        if not response.content.startswith(b"\xff\xd8"):
            raise ValueError("Studio 未返回 JPEG")
        return response.content
    data = response.json()
    if not isinstance(data, dict):
        raise ValueError(f"Studio 响应异常 {path}")
    return data


def execute(args):
    root = args.runs_dir.resolve().parent
    if args.command == "list-cases":
        fields = ("short_code", "case_sha256", "title", "ready", "reason", "route_id", "duration_s")
        return dict(
            examples=[p.stem for p in bundled_scenario_paths()],
            local=[{k: row[k] for k in fields} for row in cases.catalog(root)],
        )
    url = f"http://127.0.0.1:{args.port}"
    with httpx.Client(base_url=url, headers={"Origin": url}, trust_env=False, timeout=15) as client:
        if args.command == "start":
            item = resolve_case(args.case_key, root)
            catalog = request(client, "/api/studio/cases")
            if not any(
                row.get("ready") and row.get("case_sha256") == item["case_sha256"]
                for row in catalog.get("items", [])
            ):
                raise ValueError("目标 Studio 未找到同一可用案例，请核对端口、工作树和 sim_cases")
            body: dict = dict(items=[item], allow_live_inject=not args.frozen)
            cfg: dict = {}
            if getattr(args, "agent_ws", ""):
                cfg["target"] = "custom_ws"
                cfg["agent_ws"] = args.agent_ws.strip()
            elif getattr(args, "target", None):
                cfg["target"] = args.target
            if cfg:
                body["config"] = cfg
            return request(client, BATCH, body)
        if args.command == "inject":
            result = request(client, "/api/studio/live/inject", injection(args))
            if result.get("status") == "queued":
                print(f"queued · {result.get('inject_id')} · 请用 observe 查终态，切勿重发", file=sys.stderr)
            elif result.get("status") == "degraded_text_only":
                print(
                    f"degraded_text_only · {result.get('inject_id')} · 拍照失败已改纯文字发出（requestId={result.get('requestId')}）",
                    file=sys.stderr,
                )
            return result
        data = request(client, ACTIVE)
        if not data.get("active"):
            return dict(active=False, batch=request(client, BATCH))
        if not args.raw:
            data = {k: v for k, v in data.items() if k not in ("recent_decisions", "recent_perceptions", "latest_photo")}
        if getattr(args, "heard_only", False) and isinstance(data.get("speaking"), dict):
            sp = dict(data["speaking"])
            if sp.get("is_playing") and sp.get("text"):
                heard_n = _estimate_heard_chars(sp["text"], float(sp.get("played_s") or 0))
                if heard_n < len(sp["text"]):
                    sp["text"] = sp["text"][:heard_n] + "……（在播估算已听段）"
            data["speaking"] = sp
        if args.save_frame:
            try:
                jpeg = request(client, ACTIVE + "/frame.jpg?live=1")
                args.save_frame.parent.mkdir(parents=True, exist_ok=True)
                args.save_frame.write_bytes(jpeg)
                data["saved_frame_path"] = str(args.save_frame)
            except (ValueError, OSError, httpx.HTTPError) as exc:
                data["saved_frame_error"] = str(exc)
        return data


def _extract_common_flags(argv: list[str] | None) -> tuple[list[str], int | None, Path | None]:
    """Allow `--port` and `--runs-dir` either before or after the subcommand."""
    tokens = list(sys.argv[1:] if argv is None else argv)
    cleaned: list[str] = []
    port_override: int | None = None
    runs_override: Path | None = None
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if tok == "--port" and i + 1 < len(tokens):
            try:
                port_override = int(tokens[i + 1])
            except ValueError:
                cleaned.extend(tokens[i : i + 2])
            i += 2
            continue
        if tok.startswith("--port="):
            try:
                port_override = int(tok.split("=", 1)[1])
            except ValueError:
                cleaned.append(tok)
            i += 1
            continue
        if tok == "--runs-dir" and i + 1 < len(tokens):
            runs_override = Path(tokens[i + 1])
            i += 2
            continue
        if tok.startswith("--runs-dir="):
            runs_override = Path(tok.split("=", 1)[1])
            i += 1
            continue
        cleaned.append(tok)
        i += 1
    return cleaned, port_override, runs_override


def main(argv=None):
    cleaned, port_override, runs_override = _extract_common_flags(argv)
    parser = argparse.ArgumentParser(prog="evorealm actor", description=__doc__)
    parser.add_argument("--port", type=int, default=int(os.environ.get("EVOREALM_PORT", "8780")))
    parser.add_argument(
        "--runs-dir",
        type=Path,
        default=Path(os.environ.get("EVOREALM_RUNS_DIR", cases.ROOT / "sim_runs")),
        help="sim_runs directory (sim_cases is its sibling). Default: %(default)s",
    )
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("list-cases", prog="evorealm actor list-cases", help="List bundled names and local short codes offline")
    start = sub.add_parser("start", prog="evorealm actor start", help="Start a real batch, publishing a bundled example if needed")
    start.add_argument("--case-key", required=True, help="Bundled name, short code, SHA-256 or route ID")
    start.add_argument("--frozen", action="store_true", help="Disable live injection for a reproducible baseline")
    start.add_argument("--target", choices=("demo", "custom_ws"), default=None, help="Override agent target (demo or custom_ws)")
    start.add_argument("--agent-ws", default="", help="Run this case directly against an external Agent WebSocket URL")
    observe = sub.add_parser("observe", prog="evorealm actor observe", help="Read live wearer state and optional 3D camera JPEG")
    observe.add_argument("--save-frame", type=Path)
    observe.add_argument("--raw", action="store_true")
    observe.add_argument("--heard-only", action="store_true", help="Truncate in-flight speaking.text to estimated heard chars")
    action = sub.add_parser("inject", prog="evorealm actor inject", help="Inject one real-time virtual-human or fault action")
    action.add_argument("kind", choices=KINDS)
    action.add_argument("--actor", default="visitor")
    action.add_argument("--persona")
    action.add_argument("--intent", dest="intent_note")
    action.add_argument("--text")
    action.add_argument("--with-photo", action="store_true", default=None)
    action.add_argument("--photo-tag")
    action.add_argument("--duration", dest="duration_s", type=float)
    action.add_argument("--yaw-delta", dest="yaw_delta_deg", type=float)
    action.add_argument("--yaw", dest="yaw_deg", type=float)
    action.add_argument("--pitch", dest="pitch_deg", type=float)
    action.add_argument("--scale", type=float)
    action.add_argument("--crowd", dest="crowd_density", type=float)
    action.add_argument("--wearing", choices=("true", "false"))
    action.add_argument("--fragment", dest="fragment_id")
    args = parser.parse_args(cleaned)
    if port_override is not None:
        args.port = port_override
    if runs_override is not None:
        args.runs_dir = runs_override
    if not 1 <= args.port <= 65535:
        parser.error("端口范围 1–65535")
    if getattr(args, "wearing", None) is not None:
        args.wearing = args.wearing == "true"
    try:
        result = execute(args)
    except (httpx.HTTPError, json.JSONDecodeError) as exc:
        parser.error(f"请核查本机 Studio 端口 {args.port} 与服务状态。回执不明时先 observe，切勿重发。{exc}")
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if args.command == "inject" and result.get("status") not in ("executed", "degraded_text_only", "queued"):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
