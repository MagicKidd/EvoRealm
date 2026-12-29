"""Open WebSocket Agent Bridge for EvoRealm.

Zero closed-source dependencies. Connects Studio's Digital-Twin Device runtime either to:
1. `demo`: Built-in Zero-Key Offline Bilingual Reference Agent (loopback ephemeral port);
2. `custom_ws`: Any external AI/AR Glasses Agent speaking the open EvoRealm WebSocket protocol.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import socket

import uvicorn

from .real_ws_client import redact, transport

BASE = Path(__file__).resolve().parent
ROOT = BASE.parents[1] if (BASE.parents[1] / "pyproject.toml").is_file() else Path.cwd()
STUDIO_APK = "evorealm-1.0.0"
METHOD_VERSION = r"[\w.-]{1,64}"
TWIN_TARGETS = ("demo", "custom_ws")

LOOKUP_FAILURES = ("order deployment lookup failed", "explain agent info failed")
TOUR_REJECTIONS = (
    "tour.pack_rejected",
    "tour.script_rejected",
    "tour.catalog_rejected",
    "tour.unknown_method",
    "tour.catalog_ignored_for_file",
)
BEAT_ID = re.compile(r"(?:[A-Z]\d{2}-\d{2}|[A-Z]{1,3}\d+)", re.ASCII)
FALLBACKS = (
    "",
    "cooldown",
    "expired",
    "cancelled",
    "auth",
    "context_exceeded",
    "invalid_request",
    "rate_limit",
    "server",
    "empty",
    "stream_idle",
    "timeout",
    "upstream",
    "TimeoutError",
    "ReadTimeout",
    "ConnectTimeout",
    "RuntimeError",
    "ValueError",
    "ValidationError",
    "OSError",
    "ConnectionError",
    "JSONDecodeError",
)
DECISION_KEYS = ("action", "id", "match", "expression", "utterance", "plan_delta", "why")
CHECKPOINTS = ("1/3", "1/2", "2/3")
FRAME_STAMPS = ("server_received_ms", "pooled_ms", "model_used_ms")
OBS_KEYS = (
    "log_source",
    "source",
    "compose_retry",
    "reject",
    "compose_degraded_reason",
    "standby_kind",
    "hold_reason_code",
    "trigger_reason",
    "reused_standby",
    "phase",
    "candidate_status",
    "decision_origin",
    "wait_or_release_trigger",
    "authorized_ids",
    "queue_ids",
    "pending_withdrawn",
    "requestId",
    *FRAME_STAMPS,
)


class LaunchDenied(RuntimeError):
    pass


def bind_local() -> socket.socket:
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen()
    return sock


def director_reason(value, *, reject: bool = False) -> str:
    if value in (None, "", "None"):
        return ""
    if reject:
        return value if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.:-]{1,64}", value) else "unknown"
    return value if value in FALLBACKS else "unknown"


def reason_code(value) -> str:
    return value if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.:-]{0,64}", value) else "unknown"


def _valid_withdrawal(item) -> bool:
    return (
        isinstance(item, dict)
        and item.keys() == {"id", "reason_code"}
        and isinstance(item["id"], str)
        and bool(BEAT_ID.fullmatch(item["id"]))
        and isinstance(item["reason_code"], str)
        and bool(re.fullmatch(r"[A-Za-z0-9_]{1,64}", item["reason_code"]))
    )


def observation_fields(data: dict) -> dict:
    out = {}
    for key in OBS_KEYS:
        v = data.get(key)
        if key in ("log_source", "source"):
            if v in ("writer", "director"):
                out[key] = v
        elif key == "compose_retry":
            if type(v) in (int, bool) and v >= 0:
                out[key] = v
        elif key in ("reject", "compose_degraded_reason"):
            if key in data:
                out[key] = reason_code(v)
        elif key in FRAME_STAMPS:
            if type(v) is int and v >= 0:
                out[key] = v
        elif key in ("authorized_ids", "queue_ids", "pending_withdrawn"):
            if isinstance(v, list) and all(isinstance(i, str) and BEAT_ID.fullmatch(i) for i in v):
                out[key] = v.copy()
            elif key == "pending_withdrawn" and isinstance(v, str) and BEAT_ID.fullmatch(v):
                out[key] = [v]
            elif key == "pending_withdrawn" and type(v) is bool:
                out[key] = v
            elif key == "pending_withdrawn" and _valid_withdrawal(v):
                out[key] = v.copy()
            elif key == "pending_withdrawn" and isinstance(v, list) and all(map(_valid_withdrawal, v)):
                out[key] = [item.copy() for item in v]
        elif key == "reused_standby":
            if type(v) is bool:
                out[key] = v
        elif isinstance(v, str) and re.fullmatch(r"[\w.-]{1,96}", v):
            out[key] = v
    return out


def decision_fields(result: dict) -> dict:
    fields = {k: result.get(k) for k in DECISION_KEYS}
    if isinstance(fields["plan_delta"], dict):
        fields["plan_delta"] = {
            k: v for k, v in fields["plan_delta"].items() if k in ("theme", "omit", "insert", "prefer", "defer")
        }
    if any(
        v is not None and not isinstance(v, str) and not (k == "match" and isinstance(v, bool))
        for k, v in fields.items()
        if k != "plan_delta"
    ):
        return {}
    if fields["plan_delta"] is not None and not isinstance(fields["plan_delta"], dict):
        return {}
    fields.update(observation_fields(result))
    body = json.dumps(fields, ensure_ascii=False)
    if len(body) > 8192 or re.search(r"(?i)(?:https?|wss?)://|sk-[\w-]+|\b(?:secret|token|password)\b", body):
        return {}
    return redact(fields)


def load_public_beat_info(venue_id: str = "pit1") -> tuple[dict[str, str], set[str]]:
    script_path = BASE / "venues" / venue_id / "script.json"
    if not script_path.is_file():
        return {}, set()
    try:
        script = json.loads(script_path.read_bytes())
        if script.get("schema_version") == "tour_script_v1":
            return (
                {r["id"]: r["title"] for r in script.get("items", [])},
                {r["id"] for r in script.get("items", []) if r.get("tier") == "extended"},
            )
        if "cards" in script:
            return (
                {r["id"]: r["title"] for r in script["cards"]},
                {r["id"] for r in script["cards"] if r.get("tier") != "must"},
            )
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return {}, set()


class _QuietServer(uvicorn.Server):
    def install_signal_handlers(self) -> None:
        return None


@asynccontextmanager
async def agent(
    target: str,
    directory: Path,
    order: str,
    apk: str,
    manifest: dict,
    *,
    agent_ws: str | None = None,
    lang: str | None = None,
    venue_id: str = "pit1",
    on_spawn=None,
):
    """Connect to either the built-in zero-key Demo Agent or an external WebSocket Agent."""
    if target not in TWIN_TARGETS:
        raise LaunchDenied(f"unsupported_target:{target}")
    if not apk or "," in apk or apk.strip() != apk:
        raise LaunchDenied("apk_version_required")

    directory = Path(directory).resolve()
    (directory / "agent.jsonl").touch(exist_ok=True)
    (directory / "proxy_audit.jsonl").touch(exist_ok=True)

    script_file = BASE / "venues" / venue_id / "script.json"
    if not script_file.is_file():
        script_file = BASE / "venues" / "pit1" / "script.json"
    if script_file.is_file():
        manifest.setdefault("script_sha256", hashlib.sha256(script_file.read_bytes()).hexdigest())
        manifest.setdefault("script_version", "tour_script_v1")
        manifest.setdefault("script_commission_s", 2400)

    if target == "custom_ws":
        ws_url = (agent_ws or os.environ.get("EVOREALM_AGENT_WS", "")).strip()
        if not ws_url:
            raise LaunchDenied("custom_ws_url_required")
        transport(ws_url)
        token = os.environ.get("EVOREALM_AGENT_TOKEN", "").strip()
        manifest.update(
            agent_mode="custom_ws",
            agent_head="custom-ws",
            perception_mode="external",
            venue_service="local_simulated_twin",
        )
        yield ws_url, token
        return

    # Default `demo`: spin up the in-process zero-key bilingual Demo Agent on loopback
    from .agents.demo_agent import create_demo_app

    chosen_lang = (lang or os.environ.get("EVOREALM_LANG", "zh")).strip().lower()
    if chosen_lang not in ("en", "zh"):
        chosen_lang = "zh"
    demo_app = create_demo_app(log_path=directory / "agent.jsonl", default_lang=chosen_lang, venue_id=venue_id)
    sock = bind_local()
    port = sock.getsockname()[1]
    server = _QuietServer(
        uvicorn.Config(
            demo_app,
            host="127.0.0.1",
            port=port,
            log_config=None,
            access_log=False,
            timeout_graceful_shutdown=2,
        )
    )
    task = asyncio.create_task(server.serve(sockets=[sock]))
    try:
        while not server.started:
            if task.done():
                await task
                raise LaunchDenied("demo_agent_startup_failed")
            await asyncio.sleep(0.01)
        manifest.update(
            agent_mode="builtin_demo",
            agent_head="evorealm-demo-v1",
            method_version="evorealm.demo.v1",
            perception_mode="on",
            director_enabled=True,
            startup_verified=True,
            venue_service="builtin_demo_offline",
        )
        yield f"ws://127.0.0.1:{port}/api/evorealm/v1/realtime/ws", ""
    finally:
        server.should_exit = True
        try:
            await task
        finally:
            sock.close()
