"""Local observation and action receipts for the existing Studio walk."""
import asyncio
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import Body, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import ConfigDict, Field, model_validator

from ..real_ws_client import redact
from ..scenario import Strict


class Action(Strict):
    model_config = ConfigDict(allow_inf_nan=False)
    actor: str = "external"
    persona: str = ""
    intent_note: str = Field(default="", max_length=300)


class Tap(Action):
    kind: Literal["user_stop_tap", "stray_hall_beacon", "gps_stale_replay"]


class Photo(Action):
    kind: Literal["photo_capture"]
    photo_tag: str | None = None


class Speech(Action):
    kind: Literal["user_question", "user_command"]
    text: str = Field(pattern=r"\S", max_length=300)
    photo_tag: str | None = None
    with_photo: bool = False


class Wear(Action):
    kind: Literal["wear_toggle"]
    wearing: bool
    duration_s: float | None = Field(default=None, ge=1, le=60)


class Bleed(Action):
    kind: Literal["ambient_bleed"]
    fragment_id: str = Field(default="b6", pattern=r"^b[1-8]$")


class Disconnect(Action):
    kind: Literal["network_disconnect"]
    duration_s: float = Field(default=8, ge=1, le=30)


class Pause(Action):
    kind: Literal["pause_here"]
    duration_s: float = Field(default=8, ge=.5, le=60)


class Turn(Action):
    kind: Literal["turn_head"]
    duration_s: float = Field(default=5, ge=.5, le=30)
    yaw_deg: float | None = Field(default=None, ge=-180, le=180)
    yaw_delta_deg: float | None = Field(default=None, ge=-180, le=180)
    pitch_deg: float | None = Field(default=None, ge=-78, le=72)

    @model_validator(mode="after")
    def check_yaw(self):
        if (self.yaw_deg is None) == (self.yaw_delta_deg is None):
            raise ValueError("请指定一个绝对或相对转角")
        return self


class Pace(Action):
    kind: Literal["pace_scale"]
    scale: float = Field(ge=.3, le=1.8)
    duration_s: float = Field(default=15, ge=1, le=60)


class Crowd(Action):
    kind: Literal["crowd_burst"]
    crowd_density: float = Field(ge=0, le=1)
    duration_s: float = Field(default=15, ge=1, le=60)


Injection = Annotated[Tap | Photo | Speech | Wear | Bleed | Disconnect | Pause | Turn | Pace | Crowd,
                      Body(discriminator="kind")]
NO_STORE = {"Cache-Control": "no-store"}


def clocks(s):
    elapsed = max(0, s.budget.ms() - s.offset) / 1000 if s.rows or s.device and s.device.opened.is_set() else 0
    start = s.walk.fields["route_started_at_s"]
    route = s.route_t_s if s.route_t_s is not None else max(0, elapsed - start) if start is not None else 0
    return elapsed, route


def observe(s):
    elapsed, route = clocks(s)
    d, p = s.device, s.pos
    plan = s.walk.fields.get("planned_route", {})
    zone = next((z for z in s.venue["zones"] for x, y, right, bottom in [z["bounds"]]
                 if x <= p["x_m"] <= right and y <= p["y_m"] <= bottom), {})
    owner = (d and d.owner) or {}
    history = d.history if d else []
    slot = getattr(s.sink, "active", None) or {}
    playing = bool(d and d.is_playing)
    phase = d.speech_phase if d else "idle"

    def seconds(ms):
        return max(0, ms - s.offset) / 1000 if ms is not None else None

    def speech(r):
        mid = r.get("messageId")
        text = slot.get("text") if r is owner else None
        return dict(message_id=mid, expert=r.get("expert"), text=text or s.speech_text.get(mid, ""))

    recent = [dict(**speech(r), start_s=seconds(r.get("playing_at_ms")), end_s=seconds(r.get("ended_at_ms")),
                   duration_s=r.get("actual_audio_s", 0), phase=phase if r is owner else (r.get("reply") or {}).get("phase", "ended"))
              for r in history[-8:]]
    last = next((seconds(r["ended_at_ms"]) for r in reversed(history) if r.get("ended_at_ms") is not None), 0)
    keys = ("stage", "at_s", "log_source", "source", "model", "logical", "backend_calls", "action", "id", "match",
            "expression", "llm_ms", "had_photo", "fallback_reason", "compose_retry", "compose_degraded_reason",
            "reject", "adjustments_count", "covered_core_count",
            "hold_kind", "reserved", "variant", "automatic", "commission_s", "ended", "closing_status",
            "phase", "candidate_status", "decision_origin", "wait_or_release_trigger")
    return dict(active=True, session_id=s.id, track=s.track, control_mode=s.walk.fields["control_mode"],
                phase=s.walk.phase, elapsed_s=elapsed, route_t_s=route, route_duration_s=plan.get("duration_s"),
                route_title=plan.get("title", s.meta.get("route_id")), venue_id=s.venue["venue_id"],
                case_sha256=s.meta.get("case_sha256"), allow_live_inject=s.allow_live_inject,
                online=bool(d and d.opened.is_set() and not s.simulated_offline), wearing=not s.blocked["unworn"],
                background=s.blocked["background"], pose=p, zone_id=zone.get("id"),
                location_label=zone.get("name", s.venue["name"]),
                speaking=dict(**speech(owner), is_playing=playing, phase=phase, played_s=owner.get("actual_audio_s", 0)),
                silence_s=0.0 if playing else max(0, elapsed - last), recent_speeches=recent,
                recent_decisions=[{k: r[k] for k in keys if k in r} for r in s.decisions[-8:]],
                recent_perceptions=s.perception_events[-6:], latest_photo=s.photos[-1] if s.photos else None,
                active_overrides=s.active_overrides, injected_actions=s.injected_actions)


def acknowledge(s, msg):
    key = msg.get("inject_id")
    if not isinstance(key, str) or key not in s.pending_injections or msg.get("status") not in ("executed", "degraded_text_only", "failed"):
        return
    row, ready = s.pending_injections.pop(key)
    actual = msg.get("actual_s")
    row.update(status=msg["status"], actual_s=actual if type(actual) in (float, int) and 0 <= actual < float("inf")
               else clocks(s)[0], requestId=msg.get("requestId"), reason=str(msg.get("reason", ""))[:300])
    ready.set()


def install(app, sessions):
    def current(request):
        if request.client is None or request.client.host not in ("127.0.0.1", "localhost", "testserver", "::1"):
            raise HTTPException(403, "仅限本机访问")
        if (request.headers.get("sec-fetch-site") or "").lower() == "cross-site":
            raise HTTPException(403, "仅限本机同源访问")
        if request.headers.get("origin") not in (None, "http://" + request.headers["host"]):
            raise HTTPException(403, "仅限本机同源访问")
        return next(iter(sessions.values()), None)

    @app.get("/api/studio/live/active")
    async def active(request: Request):
        s = current(request)
        return JSONResponse(redact(observe(s)) if s else {"active": False}, headers=NO_STORE)

    @app.get("/api/studio/live/active/frame.jpg")
    async def frame(request: Request, live: bool = True):
        s = current(request)
        jpeg = None
        if s and live and not s.ending:
            sid = uuid4().hex
            future = s.snapshots[sid] = asyncio.get_running_loop().create_future()
            try:
                async with asyncio.timeout(1.5):
                    await s.ws.send_json(dict(type="snapshot.request", snapshot_id=sid))
                    jpeg = await future
            except (TimeoutError, OSError, RuntimeError):
                pass  # Fall back to the last captured frame below.
            finally:
                s.snapshots.pop(sid, None)
        if s and not jpeg:
            for photo in reversed(s.photos):
                path = s.path / photo["frame_path"]
                if path.is_file():
                    jpeg = path.read_bytes()
                    break
        if not jpeg:
            raise HTTPException(404, "暂无画面", headers=NO_STORE)
        return Response(jpeg, media_type="image/jpeg", headers=NO_STORE)

    @app.post("/api/studio/live/inject")
    async def inject(request: Request, action: Injection):
        s = current(request)
        if not s or s.ending or not s.walk.automatic or s.walk.phase == "SAVE" or s.walk.fields["takeover_at_s"] is not None:
            raise HTTPException(409, "当前没有进行中的自动测试")
        if not s.allow_live_inject:
            raise HTTPException(409, "当前为纯冻结基准运行，未开启临场注入模式" if s.meta.get("case_sha256") else "未开启临场注入模式")
        if not s.twin and action.kind in ("gps_stale_replay", "stray_hall_beacon", "wear_toggle"):
            raise HTTPException(409, "此动作需要 V1 数字孪生")
        key = uuid4().hex[:12]
        at, route = clocks(s)
        params = action.model_dump(exclude={"actor", "persona", "intent_note", "kind"}, exclude_none=True)
        row = dict(inject_id=key, at_s=at, route_t_s=route, actor=action.actor, persona=action.persona,
                   intent_note=action.intent_note, kind=action.kind, params=params, status="queued",
                   actual_s=None, requestId=None, reason="")
        row.update(ms=s.budget.ms(), type="live.inject", key="inject:"+key)
        s.injected_actions.append(row)
        s.actions.append(row)
        ready = asyncio.Event()
        s.pending_injections[key] = row, ready
        try:
            async with asyncio.timeout(2.5):
                await s.ws.send_json(dict(type="live.inject", inject_id=key, kind=action.kind, params=params))
                await ready.wait()
        except TimeoutError:
            pass  # The WS reader can still complete this receipt after the HTTP request.
        except (OSError, RuntimeError):
            acknowledge(s, dict(inject_id=key, status="failed", reason="浏览器连接已关闭"))
        return JSONResponse(redact(row), headers=NO_STORE)
