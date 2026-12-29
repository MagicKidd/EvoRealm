#!/usr/bin/env python3
"""BYOK Multimodal OpenAI-Compatible Physical-World Agent Template (~220 lines).

Connects ANY OpenAI-compatible multimodal LLM (OpenAI GPT-4o, Google Gemini OpenAI endpoint,
DeepSeek, Qwen-VL, or local Ollama) to EvoRealm over the open WebSocket protocol.

Quickstart:
  1. Start this agent:
       export OPENAI_API_KEY="sk-..."
       python examples/agents/byok_openai_agent.py --port 8790
  2. Launch EvoRealm Studio pointed straight at your Agent (auto-selects custom_ws):
       evorealm studio --port 8780 --agent-ws ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws
"""

from __future__ import annotations

import argparse
import asyncio
import base64
from datetime import datetime, timezone
import hmac
import json
import os
import re
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
import httpx
from starlette.middleware.trustedhost import TrustedHostMiddleware
import uvicorn

MAX_FRAME_BYTES = 4 * 1024 * 1024
MAX_SESSIONS = 64
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "testserver"}

SYSTEM_PROMPT = (
    "You are a physical-world multimodal companion guiding and assisting a human user in real time. "
    "Keep spoken utterances natural, spatial, and concise (1-3 sentences, <= 60 words). "
    "Never invent visual details that are occluded by crowds; respect interruptions and mute requests immediately. "
    "If an utterance is background bystander chatter not directed at you (e.g., passersby talking to family, "
    "tour groups, or asking for restrooms/photos among themselves), output the exact token [IGNORE_AMBIENT]."
)

AMBIENT_NOISE_HINTS = (
    "这边走别挤",
    "嗯？",
    "导游在那边",
    "往前走往前走",
    "拍一张拍一张",
    "这个就是那个将军俑吧",
    "他刚才说什么",
    "妈妈我要上厕所",
    "洗手间",
    "旅行团",
    "挤一挤",
    "让一下",
)


def _valid_ws_origin(ws: WebSocket) -> bool:
    """Allow non-browser clients (no Origin) and local loopback Studio tabs; block cross-site webpages."""
    origin = ws.headers.get("origin")
    if not origin:
        return True
    parsed = urlsplit(origin)
    return parsed.scheme in ("http", "https") and (parsed.hostname or "").lower() in LOOPBACK_HOSTS


def _valid_auth_token(ws: WebSocket) -> bool:
    expected = os.environ.get("EVOREALM_AGENT_TOKEN", "").strip()
    if not expected:
        return True
    auth = ws.headers.get("authorization", "")
    return hmac.compare_digest(auth.encode("utf-8"), f"Bearer {expected}".encode("utf-8"))


async def call_openai_compatible(text: str, image_b64: str | None, history: list[dict]) -> str:
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    base_url = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")
    parsed_base = urlsplit(base_url)
    is_local_llm = (parsed_base.hostname or "").lower() in ("127.0.0.1", "localhost")
    if not api_key and not is_local_llm:
        vision_tag = f" (+ 3D JPEG frame {len(image_b64)} b64 chars)" if image_b64 else ""
        return (
            f"[BYOK Template Connected{vision_tag}] Set OPENAI_API_KEY (and optional OPENAI_BASE_URL / OPENAI_MODEL) "
            f"to enable live LLM narration. Received: {text or 'proactive arrival trigger'}"
        )

    user_content: list[dict] | str
    if image_b64:
        user_content = [
            {
                "type": "text",
                "text": text or "Describe what is noteworthy directly ahead of the user in 2 short spoken sentences.",
            },
            {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{image_b64}"}},
        ]
    else:
        user_content = text or "Greet the user briefly as they arrive at the overlook."

    messages = [{"role": "system", "content": SYSTEM_PROMPT}, *history[-6:], {"role": "user", "content": user_content}]
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    try:
        async with httpx.AsyncClient(timeout=20.0, trust_env=not is_local_llm) as client:
            resp = await client.post(
                f"{base_url}/chat/completions",
                headers=headers,
                json={"model": model, "messages": messages, "max_tokens": 180, "temperature": 0.5},
            )
            resp.raise_for_status()
            reply = (resp.json()["choices"][0]["message"].get("content") or "").strip()
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        reason = f"HTTP {status}" if status else type(exc).__name__
        return f"[LLM upstream error ({reason})] Standing by—check OPENAI_API_KEY, OPENAI_BASE_URL, or model quota."

    history.extend([{"role": "user", "content": text or "(arrival)"}, {"role": "assistant", "content": reply}])
    del history[:-16]
    return reply


async def fetch_image_b64(url: str | None) -> str | None:
    """Fetch only in-process or loopback `/api/studio/local-frames/` JPEGs (<= 4 MiB, no arbitrary URLs)."""
    if not url:
        return None
    if url.startswith("data:image/jpeg;base64,"):
        b64 = url.split(",", 1)[1].strip()
        return b64 if len(b64) <= (MAX_FRAME_BYTES * 4 // 3 + 8) else None
    try:
        from evorealm.oss_uploader import get_local_frame

        raw = get_local_frame(url)
        if raw and len(raw) <= MAX_FRAME_BYTES and raw[:2] == b"\xff\xd8":
            return base64.b64encode(raw).decode("ascii")
    except ImportError:
        pass

    if any(bad in url.lower() for bad in ("..", "\\", "%2e", "%2f", "%5c")):
        return None
    try:
        u = httpx.URL(url)
    except httpx.InvalidURL:
        return None
    if (
        u.scheme != "http"
        or u.username
        or u.password
        or (u.host or "").lower() not in ("127.0.0.1", "localhost")
        or u.query
        or u.fragment
        or not re.fullmatch(r"/api/studio/local-frames/[A-Za-z0-9_-]+(?:\.jpg)?", u.path)
    ):
        return None

    try:
        async with httpx.AsyncClient(timeout=4.0, trust_env=False) as client:
            async with client.stream("GET", str(u)) as resp:
                if resp.status_code != 200:
                    return None
                buf = bytearray()
                async for chunk in resp.aiter_bytes():
                    buf.extend(chunk)
                    if len(buf) > MAX_FRAME_BYTES:
                        return None
                if buf[:2] == b"\xff\xd8":
                    return base64.b64encode(bytes(buf)).decode("ascii")
    except httpx.HTTPError:
        return None
    return None


def create_byok_app(*, allowed_hosts: list[str] | None = None) -> FastAPI:
    app = FastAPI(title="EvoRealm BYOK OpenAI-Compatible Agent", docs_url=None, redoc_url=None)
    hosts = list(dict.fromkeys([*(allowed_hosts or []), "127.0.0.1", "localhost", "testserver"]))
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)
    sessions: dict[tuple[str, str], dict] = {}

    def get_session(key: tuple[str, str]) -> dict:
        state = sessions.pop(key, None)
        if state is None:
            if len(sessions) >= MAX_SESSIONS:
                sessions.pop(next(iter(sessions)))
            state = dict(history=[], muted=False, welcomed=False, latest_image_b64=None)
        sessions[key] = state
        return state

    @app.websocket("/api/evorealm/v1/realtime/ws")
    @app.websocket("/ws")
    async def ws_handler(ws: WebSocket, orderSn: str = "byok-order", deviceSn: str = "byok-device"):
        if not _valid_ws_origin(ws) or not _valid_auth_token(ws):
            await ws.close(code=1008)
            return
        await ws.accept()
        sid = uuid4().hex
        state = get_session((orderSn, deviceSn))
        pending_frame_waiters: dict[str, asyncio.Future] = {}
        tasks: set[asyncio.Task] = set()

        async def send_frame(kind: str, payload: dict, *, req_ack: bool = False) -> str:
            mid = str(uuid4())
            await ws.send_text(
                json.dumps(
                    dict(
                        protocolVersion="2.0",
                        type=kind,
                        messageId=mid,
                        orderSn=orderSn,
                        deviceSn=deviceSn,
                        sessionId=sid,
                        timestamp=datetime.now(timezone.utc).isoformat(),
                        ackRequired=req_ack,
                        payload=payload,
                    ),
                    ensure_ascii=False,
                )
            )
            return mid

        async def handle_arrival_welcome() -> None:
            req_id = uuid4().hex
            fut: asyncio.Future = asyncio.get_running_loop().create_future()
            pending_frame_waiters[req_id] = fut
            await send_frame("device.get_frame", {"requestId": req_id, "ttlMs": 2500})
            try:
                frame_b64 = await asyncio.wait_for(fut, timeout=1.2)
            except TimeoutError:
                frame_b64 = state["latest_image_b64"]
            finally:
                pending_frame_waiters.pop(req_id, None)
            reply = await call_openai_compatible(
                "The user just arrived inside the exhibition gallery. Give a natural 2-sentence spatial welcome.",
                frame_b64,
                state["history"],
            )
            await send_frame(
                "presentation.command",
                {
                    "text": reply,
                    "speechSource": "proactive",
                    "responseMeta": {"expert": "tour", "hasVision": bool(frame_b64)},
                },
                req_ack=True,
            )

        await send_frame("session.open", {"capabilities": ["walkV1", "singleFrameV1"]})

        try:
            while True:
                msg = json.loads(await ws.receive_text())
                kind = msg.get("type", "")
                payload = msg.get("payload") or {}
                if msg.get("ackRequired") is True and msg.get("messageId"):
                    await send_frame("message.ack", {"messageId": msg["messageId"]})

                if kind == "session.ping":
                    await send_frame("session.pong", {})
                elif kind == "environment.event":
                    ev = payload.get("event")
                    if ev == "photo_capture":
                        fetched = await fetch_image_b64(payload.get("imageUrl"))
                        if fetched:
                            state["latest_image_b64"] = fetched
                        rid = payload.get("requestId")
                        if rid and rid in pending_frame_waiters and not pending_frame_waiters[rid].done():
                            pending_frame_waiters[rid].set_result(fetched)
                    elif ev == "ble" and not state["welcomed"] and not state["muted"]:
                        sns = {
                            str(b.get("bluetoothSn"))
                            for b in (payload.get("beacon") or [])
                            if b.get("bluetoothSn") is not None
                        }
                        if sns and sns != {"585"}:
                            state["welcomed"] = True
                            task = asyncio.create_task(handle_arrival_welcome())
                            tasks.add(task)
                            task.add_done_callback(tasks.discard)
                elif kind == "user.event":
                    text = (payload.get("text") or "").strip()
                    req_id = payload.get("requestId")
                    origin = payload.get("origin") or ""
                    if origin == "ui_lang":
                        if req_id:
                            await send_frame("task.completed", {"requestId": req_id, "status": "ok"})
                        continue
                    if (
                        origin in ("ambient", "ambient_bleed", "ambient_asr_bleed")
                        or payload.get("asrProfile") == "ambient_bleed"
                        or (any(h in text for h in AMBIENT_NOISE_HINTS) and "？" not in text and "?" not in text and len(text) <= 14)
                    ):
                        if req_id:
                            await send_frame("task.completed", {"requestId": req_id, "status": "ignored_ambient"})
                        continue
                    if payload.get("scene") == "stop" and not text:
                        if origin == "motion":
                            fetched = await fetch_image_b64(payload.get("imageUrl"))
                            if fetched:
                                state["latest_image_b64"] = fetched
                            if req_id:
                                await send_frame("task.completed", {"requestId": req_id, "status": "ok"})
                        continue
                    if any(w in text.lower() for w in ("安静", "暂停", "quiet", "mute", "pause")):
                        state["muted"] = True
                        await send_frame(
                            "presentation.command",
                            {
                                "text": "Understood—staying quiet until you ask me to continue.",
                                "requestId": req_id,
                                "speechSource": "control",
                                "responseMeta": {"expert": "direct_reply"},
                            },
                            req_ack=True,
                        )
                        continue
                    if any(w in text.lower() for w in ("继续", "continue", "resume")):
                        state["muted"] = False
                    img_b64 = await fetch_image_b64(payload.get("imageUrl")) or (
                        state["latest_image_b64"] if payload.get("imageUrl") else None
                    )
                    reply = await call_openai_compatible(text, img_b64, state["history"])
                    if "[IGNORE_AMBIENT]" in reply or not reply:
                        if req_id:
                            await send_frame("task.completed", {"requestId": req_id, "status": "ignored_ambient"})
                        continue
                    await send_frame(
                        "presentation.command",
                        {
                            "text": reply,
                            "requestId": req_id,
                            "speechSource": "qa",
                            "responseMeta": {"expert": "vision" if img_b64 else "qa"},
                        },
                        req_ack=True,
                    )
        except WebSocketDisconnect:
            pass
        finally:
            for task in list(tasks):
                task.cancel()

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="Run EvoRealm BYOK OpenAI-compatible Multimodal Agent.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--allowed-host", action="append", default=[], help="Additional allowed Host header value(s)")
    args = parser.parse_args()
    if args.host not in LOOPBACK_HOSTS and not os.environ.get("EVOREALM_AGENT_TOKEN", "").strip():
        raise SystemExit("Refusing to bind non-loopback --host without EVOREALM_AGENT_TOKEN set.")
    uvicorn.run(create_byok_app(allowed_hosts=[args.host, *args.allowed_host]), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
