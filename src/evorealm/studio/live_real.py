"""Studio is the device bridge. Only the isolated launcher can import the Agent."""

import asyncio
from contextlib import aclosing
import json
import math
import os
from random import Random
import re
import shutil
import time
from uuid import uuid4

import httpx
from fastapi import HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse

from .. import cases, pacing
from .._locks import try_lock_exclusive
from . import live_inject
from .twin import DigitalTwin, v1_decision
from .autopilot import WalkEvidence, WalkOwnership, END_REASONS
from ..agent_launcher import (
    FRAME_STAMPS, OBS_KEYS, BEAT_ID, LOOKUP_FAILURES, ROOT, STUDIO_APK as APK, TOUR_REJECTIONS,
    TWIN_TARGETS, LaunchDenied, METHOD_VERSION, agent, director_reason, load_public_beat_info,
)
from ..motion_mirror import DT_MS, MotionMirror, RhythmGate
from ..asr_degrade import degrade
from ..noise import Scanner, ble_stats
from ..photo_pack import DEFAULT_ROOT, PhotoPackError, load_photo_pack, select_photo
from ..schemas import BASE, Beacon, ConditionSpec
from ..oss_uploader import stage, upload, upload_session
from ..real_ws_client import (
    Budget, FULL, LIVE, V1, MOTIONS, HandshakeRejected, LimitReached, RealWsDevice, append_json, redact,
)
from ..tts_minimax import MiniMax, VOICES, tour_pronunciation

AMBIENT_FRAGMENTS = {
    "b1": "这边走别挤", "b2": "嗯？", "b3": "导游在那边", "b4": "往前走往前走",
    "b5": "拍一张拍一张", "b6": "这个就是那个将军俑吧", "b7": "他刚才说什么", "b8": "妈妈我要上厕所",
}
MANUAL_FRAGMENTS = {AMBIENT_FRAGMENTS[k]: k for k in ("b1", "b2", "b3")}
ORDER_HINT = "请填写已核实测试订单号"
DEPLOYMENT_HINT = "未获取到有效场馆部署（请检查订单号是否正确）"


def _slot_name():
    raw = os.environ.get("EVOREALM_SLOT", "").strip()
    if not raw:
        return ""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", raw):
        raise ValueError(f"invalid EVOREALM_SLOT: {raw!r}")
    return raw


SLOT = _slot_name()
LOGS = ROOT / (f"logs/evorealm-s1-{SLOT}" if SLOT else "logs/evorealm-s1")


# WS jitter, upload jitter (seconds), upload timeout probability.
WIFI = {"full": ((0, 0), (0, 0), 0), "good": ((.12, .22), (.12, .22), 0),
        "weak": ((.5, 1.1), (1.5, 3), .10), "poor": ((1.5, 3), (3.5, 6.5), .35)}


def beat_info(track="demo", venue_id="pit1"):
    return load_public_beat_info(venue_id)


def beat_titles(track="demo"):
    return beat_info(track)[0]


def pose(data):
    p = {k: float(data[k]) for k in ("x_m", "y_m", "yaw_deg", "pitch_deg")}
    if not all(map(math.isfinite, p.values())) or abs(p["pitch_deg"]) > 90:
        raise ValueError("pose")
    gait = data.get("gait", "STOPPED")
    if gait not in MOTIONS:
        raise ValueError("gait")
    return dict(
        p,
        gait=gait,
        facing=str(data.get("facing", ""))[:100],
        note=str(data.get("note", ""))[:100],
        crowd_density=min(1, max(0, float(data.get("crowd_density", .2)))),
        true_speed_mps=min(10, max(0, float(data.get("true_speed_mps", 0)))),
    )


def public(data):
    if isinstance(data, dict):
        return {k: public(v) for k, v in data.items() if v != "[redacted]" and k not in ("imageUrl", "image_url")}
    if isinstance(data, list):
        return [public(v) for v in data]
    return data


def beat_id(value):
    return value if isinstance(value, str) and BEAT_ID.fullmatch(value) else None


def observed_number(value):
    return value if type(value) in (int, float) and 0 <= value <= 86_400_000 else None


def director_decision(result):
    if "action" in result:
        return v1_decision(result)
    # cN is relative to this decision's pool, never to the current queue or the last photo.
    pool, choice = result.get("pool"), result.get("selected_id")
    selected = None
    if isinstance(pool, list) and isinstance(choice, str) and re.fullmatch(r"c[1-5]", choice):
        index = int(choice[1]) - 1
        if index < len(pool):
            selected = beat_id(pool[index])
    speak = result.get("speak_decision")
    return dict(selected_id=choice if selected else None, suggested_beat=selected,
                speak_decision=speak if speak in ("speak", "brief_pause", "hold_unsuitable") else "unknown",
                had_photo=result.get("had_photo") is True, visual_grounded=result.get("visual_grounded") is True,
                seam_reject_reason=director_reason(result.get("seam_reject_reason"), reject=True),
                fallback_reason=director_reason(result.get("fallback_reason")),
                llm_ms=observed_number(result.get("llm_ms")), decided_s=observed_number(result.get("decided_s")))


def director_hold(cp):
    until = observed_number(cp.get("hold_until")) or 0
    if "end_wall_s" in cp:
        remaining = cp["end_wall_s"] - (cp.get("quiet_since_s") or time.time())
        elapsed = max(0, cp["duration_ms"] - round(remaining * 1000)) / 1000
    else:
        elapsed = cp.get("elapsed_online_ms", 0) / 1000
    kind = cp.get("hold_kind")
    if until <= elapsed or kind not in ("transition", "announced_free_view", "free_view"):
        kind = None
    bookmark = cp.get("bookmark_until")
    now = time.time()
    away = isinstance(bookmark, (float, int)) and now < bookmark
    return dict(hold_kind="bookmark" if away else kind, bookmark_until=bookmark if away else None,
                bookmark_remaining_s=max(0.0, round(bookmark - now, 1)) if away else None,
                hold_unsuitable=cp.get("hold_unsuitable") is True,
                hold_unsuitable_since_s=observed_number(cp.get("hold_unsuitable_since_s")),
                paused=cp.get("paused") is True)


class BrowserSink:
    """One unguessable, single-use URL per command. HTTP progress is not playback."""

    def __init__(self, session, login):
        self.session = session
        self.login = login
        self.tts = MiniMax(login, session.order, session.budget)
        self.active = None
        self.playback = asyncio.Lock()

    def warm(self, min_ttl_s=10.0):
        s = self.session
        if (s.ending or s.device.stopped or s.simulated_offline or any(s.blocked.values())
                or (not s.device.opened.is_set() and not s.link)):
            return
        self.tts.warm(s.voice, min_ttl_s=min_ttl_s)

    def retire(self):
        self.tts.retire()

    async def close(self):
        await self.tts.close()

    async def play(self, text, record, progress):
        # A replacement must not start a producer until the previous clear/cancel finishes.
        async with self.playback:
            await self._play(text, record, progress)

    async def _play(self, text, record, progress):
        s = self.session
        pid = uuid4().hex
        if any(s.blocked.values()):
            reason = "摘镜" if s.blocked["unworn"] else "后台"
            record["reject_reason"] = reason
            await s.device.finish(record, "rejected", "notReady")
            await s.emit("audio.clear", play_id=pid, messageId=record["messageId"], reason="rejected")
            await self.tts.cancel()
            await s.emit(
                "audio.rejected", messageId=record["messageId"], requestId=record.get("requestId"), reason=reason
            )
            return
        done = asyncio.get_running_loop().create_future()
        record["voice_id"] = s.voice
        slot = dict(pid=pid, record=record, progress=progress, done=done, text=text, claimed=False)
        self.active = slot
        reason = "cancelled"
        ext = getattr(self.tts, "ext", "wav")
        try:
            await s.emit(
                "presentation.command",
                play_id=pid,
                epoch=record["playEpoch"],
                text=text,
                expert=record.get("expert"),
                messageId=record["messageId"],
                requestId=record["requestId"],
                speech_mode="web_speech" if getattr(self.tts, "use_web_speech", False) else "stream",
                url=f"/api/studio/tts/{s.id}/{pid}.{ext}",
            )
            await done
            reason = "finished"
        finally:
            if (record.get("reply") or {}).get("phase") == "interrupted":
                reason = "interrupted"
            elif record.get("error") == "TimeoutError":
                # The device watchdog starts before the browser receives the command.
                reason = "start_timeout" if record["playing_at_ms"] is None else "stall_timeout"
            if self.active is slot:
                self.active = None
            try:
                await s.emit("audio.clear", play_id=pid, messageId=record["messageId"], reason=reason)
            finally:
                await self.tts.cancel()
                self.warm(min_ttl_s=3.0)

    def stream(self, pid):
        slot = self.active
        if (
            not slot
            or slot["pid"] != pid
            or slot["claimed"]
            or slot["done"].done()
            or self.session.device.owner is not slot["record"]
        ):
            raise HTTPException(404)
        slot["claimed"] = True

        async def chunks():
            if self.active is not slot:
                return
            r = slot["record"]
            ext = getattr(self.tts, "ext", "wav")
            r["mp3"] = f'audio/{r["playEpoch"]:04}.{ext}'
            # A slow browser must not keep the synthesis socket open for the full playback.
            queue = asyncio.Queue()

            async def produce():
                try:
                    if self.active is not slot:
                        return
                    source = self.tts.stream(slot["text"], r, voice_id=r["voice_id"])
                    with (self.session.path / r["mp3"]).open("xb") as out:
                        async with aclosing(source):
                            async for chunk in source:
                                if self.active is not slot:
                                    return
                                out.write(chunk)
                                queue.put_nowait(chunk)
                    slot["complete"] = True
                except Exception:
                    if self.active is slot and not slot["done"].done():
                        slot["done"].set_exception(IOError("MiniMax"))
                finally:
                    queue.put_nowait(None)

            producer = asyncio.create_task(produce())
            try:
                while (chunk := await queue.get()) is not None:
                    if self.active is not slot:
                        break
                    yield chunk
            finally:
                if not producer.done():
                    producer.cancel()
                await asyncio.gather(producer, return_exceptions=True)

        return StreamingResponse(
            chunks(), media_type=getattr(self.tts, "media_type", "audio/wav"),
            headers={"Cache-Control": "no-store", "Accept-Ranges": "none", "X-Content-Type-Options": "nosniff"},
        )

    async def event(self, msg):
        slot = self.active
        if not slot or msg.get("play_id") != slot["pid"] or slot["done"].done():
            return
        r = slot["record"]
        if msg.get("epoch") != r["playEpoch"] or self.session.device.owner is not r:
            return
        kind = msg["type"]
        if kind == "audio.playing" and slot["claimed"] and r.get("mp3"):
            await slot["progress"](max(float(msg["time"]), 1e-6))
        elif kind == "audio.interrupted":
            await self.session.device.interrupt()
        elif kind == "audio.ended" and slot.get("complete") and r["playing_at_ms"] is not None:
            await slot["progress"](float(msg["time"]))
            slot["done"].set_result(None)
        elif kind in ("audio.error", "audio.stalled", "audio.ended"):
            slot["done"].set_exception(IOError(kind))


class StudioDevice(RealWsDevice):
    """Delay the outbound frames in order without sleeping in the sensor or receive loop."""

    async def receive(self, frame):
        s = self.sink.session
        if frame["type"] == "presentation.command" and frame.get("messageId"):
            s.speech_text[frame["messageId"]] = (frame.get("payload") or {}).get("text", "")
            if len(s.speech_text) > 10:
                s.speech_text.pop(next(iter(s.speech_text)))
        if self.profile == V1 and frame["type"] == "device.get_frame" and s.wifi != "full":
            # The single WS reader preserves order. Device TTL starts at receipt.
            link = self.ws
            await asyncio.sleep(s.radio.uniform(*WIFI[s.wifi][0]))
            if link is not self.ws or s.simulated_offline or s.ending:
                return
        if self.profile == V1 and frame["type"] == "device.get_frame":
            if self.frame_network != "simulated_network":
                self.frame_network = ("real_oss_with_sim_jitter" if s.wifi != "full"
                                      or self.v1_faults.get("upload_slow_ms") else "real_oss")
            rid = (frame.get("payload") or {}).get("requestId")
            if isinstance(rid, str) and rid.strip() and rid not in self.frame_ids:
                await s.twin.event("get_frame", request_id=rid)
        return await super().receive(frame)

    async def send(self, kind, payload, *, mid=None):
        s = self.sink.session
        if s.wifi == "full" and not s.uplinks:
            return await super().send(kind, payload, mid=mid)
        if self.ws is None or s.ending or s.simulated_offline:
            return False
        ws = self.ws
        camera_epoch = self.walk.epoch if self.profile == V1 and payload.get("event") == "photo_capture" else None
        due = time.monotonic() + s.radio.uniform(*WIFI[s.wifi][0])
        confirm = kind == "user.event" or payload.get("event") == "photo_capture"
        terminal = kind == "presentation.command.reply" and mid

        async def transmit():
            async with s.send_lock:
                wait = max(0, due - time.monotonic())
                if self.profile == V1 and payload.get("event") in ("photo_capture", "photo_capture_result"):
                    timing = self.frame_requests.get(payload.get("requestId"))
                    if timing and wait > 0:
                        timing["sim_network_delay_ms"] += round(wait*1000)
                        if timing["network_mode"] == "real_oss":
                            timing["network_mode"] = "real_oss_with_sim_jitter"
                await asyncio.sleep(wait)
                if self.ws is not ws or s.simulated_offline or s.ending:
                    return False
                if camera_epoch is not None and (not self.wearing or camera_epoch != self.walk.epoch):
                    return False
                if self.profile == V1 and payload.get("event") == "motion" and (
                    not self.wearing or payload["walkEpoch"] != self.walk.epoch
                ):
                    return False
                return await super(StudioDevice, self).send(kind, payload, mid=mid)

        def settled(task):
            # Even a frame cancelled before the coroutine's first tick owes its receipt.
            s.uplinks.discard(task)
            s.terminals.discard(task)
            failed = task.cancelled() or task.exception() is not None or not task.result()
            if terminal and failed:
                self.pending.append((payload, mid))
            if not confirm and not task.cancelled() and task.exception() is not None:
                s.warning_count += 1

        task = asyncio.create_task(transmit())
        s.uplinks.add(task)
        if terminal:
            s.terminals.add(task)
        task.add_done_callback(settled)
        return await task if confirm else True


def photo_origin(frame):
    return {k: frame[k] for k in ("image_source", "photo_id", "photo_tags", "photo_fallback") if k in frame}


def validate_case_start(start, root, boot_id):
    if "case_sha256" not in start:
        if str(start.get("route_id", "")).startswith("case_"):
            raise cases.Problem("E_SCHEMA", "冻结路线缺少案例摘要")
        return None
    if start.get("studio_boot_id") != boot_id:
        raise cases.Problem("E_SCHEMA", "Studio 已重启，请刷新页面后重选")
    case = cases.read_case(root, start["case_sha256"])
    env, route = case["env"], case["route"]
    expected = dict(x_m=274, y_m=36, yaw_deg=180, pitch_deg=-3) if env["approach_from_east"] else route["waypoints"][0]
    snapshot = start.get("pose") or {}
    if (start.get("autopilot") is not True or start.get("allow_software") is not False
            or start.get("route_id") != route["route_id"] or start.get("venue_id") != route["venue_id"]
            or cases.digest(start.get("planned_route")) != case["planned_route_sha256"]
            or cases.canonical(start.get("config")) != cases.canonical(env)
            or any(start.get(k) != env[k] for k in ("profile", "noise", "voice"))
            or start.get("target") not in (env["target"], "custom_ws")
            or start.get("auto_capture") is not env["auto_capture"]
            or any(snapshot.get(k) != expected[k] for k in ("x_m", "y_m", "yaw_deg", "pitch_deg"))
            or any(snapshot.get(k) != env[k] for k in ("scene_version", "lighting"))):
        raise cases.Problem("E_SCHEMA", "实际画面、计划或配置与冻结案例不符")
    return case


class Session:
    twin = None
    wifi = "full"
    uplinks = ()
    ambient_job = None

    def __init__(self, ws, start, venues, jpeg_bytes, ownership=None, *, photo_root=DEFAULT_ROOT, frozen=None):
        self.walk = WalkEvidence(start, ownership or WalkOwnership())
        self.batch = None
        self.stop_requested = asyncio.Event()
        self.ws, self.jpeg_bytes = ws, jpeg_bytes
        self.id = uuid4().hex
        self.track = start.get("target", "demo")
        self.agent_ws = (start.get("agent_ws") or (start.get("config") or {}).get("agent_ws") or "").strip() or None
        self.lang = (start.get("lang") or (start.get("config") or {}).get("lang") or "").strip() or None
        self.profile = start.get("profile", V1)
        site = venues()[start["venue_id"]]
        self.venue = json.loads(site.read_bytes())
        if self.track not in TWIN_TARGETS or self.profile not in (LIVE, FULL, V1):
            raise ValueError("target")
        if self.profile != V1:
            raise ValueError("twin profile")
        condition = ConditionSpec.model_validate_json((BASE / "conditions/realistic.json").read_bytes())
        # The historic preset defaults to legacy distance jitter. Use its RF path for live walks.
        condition.ble.physical_rf = True
        config = start.get("config", {})
        dense = self.profile == V1 and (config.get("v1_faults") or {}).get("dense_beacons") is True
        if dense:
            condition.ble.beacon_layout = "dense_future"
        beacon_file = "beacons_dense_future.json" if (dense and site.with_name("beacons_dense_future.json").is_file()) else "beacons.json"
        self.beacons = [Beacon.model_validate(b) for b in json.loads(site.with_name(beacon_file).read_bytes())]
        self.scanner = Scanner(self.beacons, condition, pit_rect=self.venue.get("scene_3d", {}).get("pit_rect"))
        self.mirror, self.rhythm = MotionMirror(condition.seed), RhythmGate()
        self.telemetry = {}
        self.radio = Random(condition.seed)
        self.uplinks = set()
        self.terminals = set()
        self.upload_waits = set()
        self.send_lock = asyncio.Lock()
        self.reconnects = 0
        self.distance = self.peak = 0.0
        self.last_motion = self.last_scan = self.last_capture = -math.inf
        self.motion_state = self.stop_yaw = self.sensor = self.scan_link = None
        self.auto_capture = self.profile in (FULL, V1) and start.get("auto_capture", self.profile != V1) is True
        self.pending_capture = self.queued_capture = self.photo_job = self.job_key = None
        self.ending = False
        self.session_end_ms = None
        self.simulated_offline = False
        self.previous_capture = -math.inf
        self.probe_key = self.probe_frame = self.probe_failure = None
        self.latest_photo = None
        self.decisions = []
        self.perception_events = []
        self.perception_key = None
        self.insight = self.awaiting_insight = None
        self.director_calls_log = []
        self.titles, self.extended = beat_info(self.track, start["venue_id"])
        self.director_socket = self.director_scope = None
        self.connection_gen = 0
        self.last_attempt = self.last_result = self.last_hold = self.last_play = None
        self.pending_attempt = self.last_boundary = None
        self.photo_generation = 0
        self.order = f"evorealm-{self.track}-{self.id}"
        if not isinstance(self.order, str) or not re.fullmatch(r"[\w.-]{1,96}", self.order, re.ASCII):
            raise ValueError(ORDER_HINT)
        initial = start["pose"]
        if self.profile == V1:
            # A walk starting on the route uses its authored first point. An
            # approach starts on the plaza, not at the destination waypoint.
            if self.walk.automatic and not config.get("approach_from_east"):
                first = start["planned_route"]["waypoints"][0]
                initial = dict(initial, **{k: first[k] for k in ("crowd_density", "note", "facing") if k in first})
            density = config.get("density")
            if density is None:
                density = initial.get("crowd_density")
            if isinstance(density, str) and density:
                density = float(density)
            if type(density) not in (int, float) or not math.isfinite(density):
                density = .2
            initial = dict(initial, crowd_density=density)
        self.pos = pose(initial)
        self.ble_windows = []
        self.last_pos_xy = self.pos["x_m"], self.pos["y_m"]
        self.angle_from = None
        self.pose_ms = 0
        self.origin_xy = self.last_pos_xy
        self.repositioned = False
        self.path = LOGS / ("studio-" + self.id)
        self.budget = Budget(None, None, None, None)
        self.voice = start.get("voice", VOICES[0])
        self.noise = start.get("noise", "quiet")
        if self.voice not in VOICES or self.noise not in ("quiet", "hall", "peak"):
            raise ValueError("sound settings")
        self.acoustics = []
        self.capture_results = []
        self.warning_count = 0
        self.offset = 0
        self.actions = []
        self.allow_live_inject = self.walk.automatic and start.get("allow_live_inject", not (
            frozen or start.get("case_sha256") or self.walk.fields["batch_id"])) is True
        self.injected_actions, self.pending_injections = [], {}
        self.speech_text, self.snapshots = {}, {}
        self.route_t_s, self.active_overrides = None, {}
        self.blocked = dict(unworn=False, background=False)
        self.device = self.sink = self.link = self.job = None
        self.rows, self.photos, self.offsets = [], [], {}
        self.save = False
        pack_id = config.get("photo_pack")
        self.photo_pack = None
        self.pack_capture_seq = 0
        if pack_id not in (None, ""):
            self.photo_pack = load_photo_pack(photo_root, pack_id, {start["venue_id"]: self.venue}, start["venue_id"])
        if self.walk.automatic:
            signal = config.get("signal") or {}
            self.scanner.set_signal_level(signal.get("ble", "standard"))
            self.wifi = signal.get("wifi", "full")
            if self.wifi not in WIFI:
                raise ValueError("wifi")
        self.meta = dict(
            deviceSn="studio-" + self.id,
            **self.walk.fields, allow_live_inject=self.allow_live_inject,
            config=dict(target=self.track, profile=self.profile, voice=self.voice, noise=self.noise,
                        photo_size=config.get("photo_size"), density=config.get("density"),
                        photo_pack=self.photo_pack.pack_id if self.photo_pack else None,
                        signal=dict(ble=self.scanner.level, wifi=self.wifi),
                        approach_from_east=config.get("approach_from_east") is True,
                        commandless_start=config.get("commandless_start") is True),
            evidence="real_agent", execution_mode="studio_live",
            initial_voice=self.voice,
            initial_noise=self.noise,
            initial_auto_capture=self.auto_capture,
            sensor_seed=condition.seed,
            ble=condition.ble.model_dump(),
            acoustic_events=self.acoustics,
            live_walk=True,
            track=self.track,
            deployment_observed=True,
            orderSn=self.order,
            source_route_id=start["route_id"],
            venue=self.venue,
            venue_service="builtin_demo_offline" if self.track == "demo" else "custom_ws_agent",
            milvus_pool_c="not_applicable",
            vlm_domain="3d_render_no_ref",
            asr_coverage="text_bypassed",
            condition=dict(condition_id="real_agent", device_profile=self.profile, apk_version=APK),
        )

        if frozen:
            env = frozen["env"]
            if self.photo_pack and self.photo_pack.pack_sha256 != frozen["photo_pack"]["pack_sha256"]:
                raise cases.Problem("E_ASSET", "照片集已变化")
            self.meta.update(case_sha256=frozen["case_sha256"], config=env, scene_version=env["scene_version"],
                             lighting=env["lighting"], crowd_seed=env["crowd_seed"], gait_version="auto_v1",
                             compiler="tour_sim.compile_scenario.v1", runtime_versions=cases.runtime_versions(),
                             map_sha256=cases.digest(self.venue))
        if self.profile == V1:
            self.meta.update(self.scanner.rf_metadata())
            self.twin = DigitalTwin(self, config)
        self.record_lighting(start["pose"])
        if self.photo_pack:
            self.meta["photo_pack"] = self.photo_pack.identity()

    def record_lighting(self, snapshot):
        # Studio-only provenance. pose() strips presentation fields before device input.
        if self.venue["venue_id"] != "pit1" or self.walk.automatic:
            return
        look = snapshot.get("scene_version")
        if look in ("pit1_s25", "legacy"):
            self.meta["scene_version"] = look
        light = snapshot.get("lighting")
        if light in ("normal", "bright", "dim"):
            self.meta["lighting"] = light
        elif light == "legacy":
            self.meta.pop("lighting", None)

    async def emit(self, kind, **values):
        if kind == "warning":
            self.warning_count += 1
            self.walk.receipt(values.get("key"), "failed")
        elif kind in ("sent", "device", "stopped"):
            status = "failed" if kind == "stopped" and not values["active"] else "executed"
            self.walk.receipt(values.get("key"), status, values.get("requestId"))
        elif kind == "photo.status" and values["status"] == "failed":
            self.walk.receipt(values.get("key"), "failed")
        await self.ws.send_json(public(redact(dict(type=kind, **values))))

    def physical_beacon(self):
        if not self.beacons:
            return None
        def distance(b):
            return math.hypot(self.pos["x_m"] - b.x_m, self.pos["y_m"] - b.y_m)

        b = min(self.beacons, key=distance)
        metres = distance(b)
        rssi = self.scanner.filtered_rssi.get(b.sn)
        return dict(sn=b.sn, distance_m=metres, in_range=metres <= b.radius_m or rssi is not None, rssi=rssi)

    def photo_ready(self):
        return not self.simulated_offline and self.device.opened.is_set() and not any(self.blocked.values())

    def sensor_pose(self, ms):
        p = dict(self.pos, motion=self.pos["gait"])
        if self.angle_from is not None:
            fraction = min(1, max(0, (ms - self.pose_ms) / self.pose_span))
            yaw, pitch = self.angle_from
            p["yaw_deg"] = yaw + ((p["yaw_deg"] - yaw + 180) % 360 - 180) * fraction
            p["pitch_deg"] = pitch + (p["pitch_deg"] - pitch) * fraction
        return p

    async def sense(self, ms):
        d, p = self.device, self.sensor_pose(ms)
        now = ms / 1000
        angular, changed, shifted = self.mirror.step(ms, p)
        if self.twin and d.wearing:
            # Step hardware IMU pedometry before any network await so host I/O jitter
            # or offline socket blips cannot spuriously trip WalkMeterSim's 500ms gap reset.
            tick_ms = (self.offset + ms) if self.offset else d.budget.ms()
            if d.walk.at_ms is not None and tick_ms > d.walk.at_ms:
                step_t = d.walk.at_ms
                while tick_ms - step_t > 200:
                    step_t += 200
                    d.walk.step(step_t, p)
            d.walk.step(tick_ms, p)
        self.peak = max(self.peak, angular)
        sensor, engine = self.mirror.reading(ms, p, self.peak, changed, shifted)
        stable = sensor["capture_stable"] and not engine["movement_evidence"]
        refresh = not self.sensor or sensor["capture_stable"] != self.sensor["capture_stable"]
        self.sensor = sensor
        state = engine["trusted_state"]
        connected = d.opened.is_set() and not self.simulated_offline
        attach = connected and self.scan_link is not d.ws
        if self.twin and not d.wearing:
            self.scan_link = None
            connected = False
        if self.twin:
            scan_due = connected and self.twin.scan_due(time.monotonic(), attach)
        else:
            scan_due = attach or (ms - self.last_scan >= 2000 and time.monotonic() - d.last_scan >= 2)
        if connected and scan_due:
            if attach:
                self.stop_yaw, self.rhythm.moved = None, True
                self.latest_photo = None
                if self.track in TWIN_TARGETS:
                    _, cp = self.tour_root()
                    self.probe_key = cp.get("scene_probe") or (cp.get("scene_verdict") or {}).get("key")
                await self.expire_capture("连接已切换")
            self.scan_link = d.ws
            scan, drift = self.scanner.scan(ms // 2000 * 2, p, attach=attach)
            if scan is not None:
                seq = d.scan_seq if self.twin else None
                sent = await d.scan(scan["beacon"])
                if self.twin and d.scan_seq != seq:
                    window = self.scanner.window(now, p, attach, d.last_ble_sample, drift)
                    self.ble_windows.append(window)
                    append_json(self.path / "ble_windows.jsonl", window)
                if sent and self.twin:
                    await self.twin.location(p, scan["beacon"], attach)
            self.last_scan = ms
        if self.twin and connected:
            await d.motion(state, suspected_slow_moving=engine["suspected_slow_moving"],
                           movement_evidence=engine["movement_evidence"])
        if self.profile == FULL and connected and (attach or state != self.motion_state or ms - self.last_motion >= 2000):
            if await d.motion(state, suspected_slow_moving=engine["suspected_slow_moving"],
                              movement_evidence=engine["movement_evidence"]):
                self.last_motion, self.motion_state = ms, state
        if refresh or changed or shifted or ms % 120 == 0 or ms % 1000 == 0:
            row = dict(t_s=now, sensor=sensor, device_engine=engine, true_motion=p["motion"],
                       true_speed_mps=p["true_speed_mps"], distance_m=self.distance,
                       displacement_m=math.dist(self.last_pos_xy, self.origin_xy), repositioned=self.repositioned,
                       physical_beacon=self.physical_beacon())
            self.telemetry[ms // 1000] = row
            await self.emit("telemetry", **row)
            self.peak = 0.0
        if self.twin:
            return await self.twin.sense(ms, p, connected and stable and state == "STOPPED",
                                         stopped_since=engine.get("stop_ready_s"))
        if self.pending_capture and now - self.last_capture >= 4:
            await self.expire_capture("相机未响应")
        if state != "STOPPED":
            self.stop_yaw, self.rhythm.moved = None, True
        if not self.auto_capture or not self.photo_ready():
            return
        turned = self.stop_yaw is not None and abs((p["yaw_deg"] - self.stop_yaw + 180) % 360 - 180) >= 45
        available = stable and now - self.last_capture >= 12 and not self.pending_capture and (
            not self.photo_job or self.photo_job.done())
        if self.stop_yaw is None or (turned and available):
            self.rhythm.moved = True
        # A stop edge may precede 600 ms stability or fall inside the cooldown.
        if self.rhythm.trigger(now, engine, available=available, stable_ready=stable) is None:
            return
        self.previous_capture = self.last_capture
        self.stop_yaw, self.last_capture = p["yaw_deg"], now
        self.pending_capture = dict(capture_id=uuid4().hex, trigger="auto_turn" if turned else "auto_stop")
        await self.emit("capture.request", **self.pending_capture)

    async def sensors(self):
        while not self.rows:
            await asyncio.sleep(0.02)
        ms = DT_MS if self.twin else 0
        while True:
            elapsed = self.budget.ms() - self.offset
            if elapsed < ms:
                await asyncio.sleep((ms - elapsed) / 1000)
                continue
            # Never replay an old pose through a long gap as fresh stability.
            if elapsed - ms > 200:
                fidelity = self.walk.fidelity
                fidelity["sensor_gaps"] += 1
                fidelity["max_pose_gap_ms"] = max(fidelity["max_pose_gap_ms"], elapsed - ms)
                ms = elapsed // DT_MS * DT_MS
                self.mirror.previous = None
                self.peak = 0.0
            # A suspended browser must not keep feeding a frozen walking gait.
            if self.walk.automatic and time.monotonic() - self.walk.last_pose > .6 and self.pos["true_speed_mps"]:
                self.pos = dict(self.pos, gait="STOPPED", true_speed_mps=0)
            await self.sense(ms)
            ms += DT_MS

    def tail(self, name):
        path = self.path / name
        if path.exists():
            with path.open("rb") as fp:
                fp.seek(self.offsets.get(name, 0))
                for line in fp:
                    if line.endswith(b"\n"):
                        self.offsets[name] = fp.tell()
                        yield json.loads(line)

    async def check_deployment(self):
        self.meta["deployment_observed"] = True
        return

    async def observe_perception(self, client) -> bool:
        d, link = self.device, self.device.ws
        if (self.twin and not self.rows) or self.simulated_offline or not d.opened.is_set() or link is None:
            self.perception_key = None
            return True
        try:
            response = await client.get("/_evorealm/perception", params={"order_sn": d.order, "device_sn": d.device})
            if response.status_code in (404, 405, 501):
                return False
            response.raise_for_status()
            payload = response.json()
        except (httpx.HTTPError, ValueError):
            return True
        if (d.ws is not link or not d.opened.is_set() or self.simulated_offline
                or not isinstance(payload, dict) or payload.get("present") is not True):
            return True
        sources = payload.pop("speech_sources", {})
        if self.twin and sources:
            for record in reversed(d.history):
                source = sources.get(record["messageId"])
                if source in ("control", "qa"):
                    record.setdefault("speech_source", source)
        key = (link, *(payload.get(k) for k in ("line", "crowd", "notice", "next_env_hint", "return_probe")))
        if self.twin:
            key = (link, payload)
        if key == self.perception_key:
            return True
        self.perception_key = key
        row = dict(at_s=max(0, self.budget.ms() - self.offset) / 1000, **payload)
        self.perception_events.append(row)
        await self.emit("world_perception", **row)
        return True

    async def poll_perception(self):
        match = re.fullmatch(r"ws://127\.0\.0\.1:(\d+)/api/evorealm/v1/realtime/ws", self.device.url)
        if not match:
            return
        async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{match[1]}", timeout=.3, trust_env=False) as client:
            while True:
                start = time.monotonic()
                if self.rows:
                    supported = await self.observe_perception(client)
                    if not supported:
                        return
                await asyncio.sleep(max(0, start + .5 - time.monotonic()))

    async def monitor(self):
        observer = asyncio.create_task(self.poll_perception()) if self.track in TWIN_TARGETS else None
        try:
            await self.monitor_loop()
        finally:
            if observer:
                observer.cancel()
                await asyncio.gather(observer, return_exceptions=True)

    async def monitor_loop(self):
        d = self.device
        previous = None
        scene_error = None
        while True:
            for row in self.tail("wire_real.jsonl"):
                await self.emit("wire", data=row)
                f = row.get("frame") or {}
                if (
                    self.twin
                    and row.get("direction") == "down"
                    and f.get("type") == "presentation.command"
                    and (
                        ((f.get("payload") or {}).get("responseMeta") or {}).get("expert") == "tour"
                        or (f.get("payload") or {}).get("speechSource") == "proactive"
                    )
                    and not any(d_row.get("stage") == "activation" for d_row in self.decisions)
                ):
                    at_s = round(self.twin.at_s(), 3)
                    arr = getattr(self.twin, "arrival", None)
                    delay = round(max(0.0, at_s - arr), 3) if isinstance(arr, (int, float)) else None
                    await self.record_director("activation", automatic=True, task_id=f"ws-{self.id[:8]}",
                                               activation_delay_s=delay)
                    await self.record_director("state", commission_s=2400, paused=False, ended=False)
            for row in self.tail("agent.jsonl"):
                await self.emit("log", data=row)
                if row["event"] in TOUR_REJECTIONS:
                    raise LaunchDenied(row["event"])
                if self.twin and row["event"] == "tour.activation":
                    if not any(d_row.get("stage") == "activation" for d_row in self.decisions):
                        at_s = round(self.twin.at_s(), 3)
                        arr = getattr(self.twin, "arrival", None)
                        delay = round(max(0.0, at_s - arr), 3) if isinstance(arr, (int, float)) else None
                        await self.record_director("activation", automatic=bool(row.get("automatic", True)),
                                                   task_id=str(row.get("task_id") or f"demo-{self.id[:8]}"),
                                                   activation_delay_s=delay)
                        await self.record_director("state", commission_s=2400, paused=False, ended=False)
                if self.twin and row["event"] == "tour.decision":
                    await self.record_director("decision_v1", **{k: v for k, v in row.items() if k not in ("at_ms", "event")})
                if self.twin and row["event"] == "tour.checkpoint":
                    await self.record_director("checkpoint", due=row["due"])
                if row["event"] == "tour.director":
                    if self.twin and "protocol" in row:
                        self.director_calls_log.append(row)
                        # The resident may consume a decision between two checkpoint polls.
                        await self.record_director("director_call_v1", logical=row["logical"],
                                                   llm_ms=row["llm_ms"], had_photo=row["photo"],
                                                   fallback_reason=row["fallback"], action=row["action"],
                                                   protocol=row["protocol"], backend_calls=row["backend_calls"],
                                                   rate_limited=row["rate_limited"],
                                                   **{k: row[k] for k in ("id", "match", "expression", "has_plan_delta",
                                                                          "model", "physical_attempts", *OBS_KEYS)
                                                      if k in row})
                    else:
                        await self.observe_insight(row)
                if row["event"] == "tour.start":
                    self.meta["director_start_observed"] = bool(
                        re.fullmatch(METHOD_VERSION, row.get("method", "")) and row.get("director") is True)
                if row["event"] == "tour.scene_probe_failed":
                    scene_error = row.get("reason", "unknown")
                if row["event"] == "slow work dropped" and not scene_error:
                    reason = row.get("reason")
                    scene_error = reason if reason and reason != "unknown" else "SlowWorkDropped"
                if row["event"] in LOOKUP_FAILURES:
                    raise LaunchDenied(row["event"])
            if self.link and self.link.done() and not d.stopped:
                if not self.rows:
                    await self.link
                else:
                    await self.emit("warning", reason="Agent 连接失败，可按 X 重连")
                await asyncio.gather(self.link, return_exceptions=True)
                self.link = None
            connected = d.opened.is_set() and not self.simulated_offline
            if connected and not self.rows:
                await self.check_deployment()
                if not d.opened.is_set():
                    continue
            ms = self.budget.ms()
            if connected and not self.rows:
                self.offset = ms
                self.distance = 0.0
                self.last_pos_xy = self.pos["x_m"], self.pos["y_m"]
                self.origin_xy = self.last_pos_xy
                self.repositioned = False
                self.walk.last_pose = time.monotonic()
                if self.twin:
                    # Finish attach on the same pose and clock as trace[0] before announcing online.
                    await self.sense(0)
            t = (ms - self.offset) // 1000 if self.rows else 0
            if not connected and previous and previous[0] == "online" and not self.simulated_offline:
                await self.cancel_inputs(disconnected=True)
            elif connected and previous and previous[0] != "online":
                if self.rows:
                    self.reconnects += 1
                self.sink.warm()
            if not connected:
                self.perception_key = None
            if connected and self.track in TWIN_TARGETS:
                await self.observe_scene(scene_error)
            scene_error = None
            if connected or self.rows:
                if not self.rows or t > self.rows[-1]["t_s"]:
                    self.rows.append(dict(t_s=t, pos=self.pos, connected=connected))
                elif not connected:
                    self.rows[-1]["connected"] = False
            state = (
                "terminated"
                if d.stopped
                else "online" if connected else "reconnecting" if self.link else "offline"
            )
            reason = None
            if not connected and self.rows and not self.simulated_offline and not d.stopped:
                reason = d.disconnect_reason or ("远端关闭" if not self.link else None)
            key = state, t, d.epoch, bool(d.owner), tuple(self.budget.used.values()), self.simulated_offline, reason
            if key != previous:
                await self.emit(
                    "connection",
                    state=state,
                    simulated_offline=self.simulated_offline,
                    disconnect_reason=reason,
                    t_s=t,
                    ms=ms,
                    used=self.budget.used,
                    busy=bool(d.owner),
                    blocked=self.blocked,
                )
                previous = key
            if self.walk.automatic:
                now = time.monotonic()
                if d.stopped:
                    self.walk.reason = "session_terminated"
                elif self.walk.lost_since is not None and now - self.walk.lost_since >= 15:
                    self.walk.reason = "webgl_lost"
                elif self.walk.fields["takeover_at_s"] is None and now > self.walk.deadline:
                    self.walk.reason = "watchdog_timeout"
                if self.walk.reason and not self.stop_requested.is_set():
                    return
            await asyncio.sleep(0.08)

    def tour_root(self):
        for root in (self.path / "data").glob("expert-root-*.json"):
            try:
                data = json.loads(root.read_bytes())
            except (OSError, ValueError):
                continue  # A checkpoint replacement can overlap this poll.
            if not isinstance(data, dict):
                continue
            task = data.get("task")
            metadata = task.get("metadata") if isinstance(task, dict) else None
            if not isinstance(metadata, dict) or metadata.get("task_expert") != "tour":
                continue
            if task.get("session_id") and task["session_id"] != self.device.sid:
                continue
            if isinstance(data.get("checkpoint"), dict):
                cp = data["checkpoint"]
                if self.twin and "completed" in (task.get("status"), data.get("status")):
                    cp = dict(cp, ended=True)
                return task.get("task_id"), cp
        return None, {}

    async def finish_probe(self, failure=None):
        frame, self.probe_frame = self.probe_frame, None
        result = dict(capture_id=frame["capture_id"], trigger=frame["trigger"], t_s=frame["t_s"],
                      beat_id=self.probe_beat, matched=None if failure else self.probe_match,
                      failed_reason=failure)
        frame["scene_verdict"] = result
        frame.setdefault("scene_verdicts", []).append(result)
        await self.emit("scene", **result, **photo_origin(frame))

    def director_generation(self):
        if self.director_socket is not self.device.ws:
            self.connection_gen += 1
            self.director_socket = self.device.ws
            self.insight = self.awaiting_insight = None
        return self.connection_gen

    def join_insight(self):
        log, decision = self.insight, self.awaiting_insight
        if not log or not decision:
            return False
        if (log["connection_gen"] != decision["connection_gen"]
                or abs(log["at_s"] - decision["at_s"]) > 5
                or (log["llm_ms"], log["photo"]) != (decision["llm_ms"], decision["had_photo"])):
            return False
        self.insight = self.awaiting_insight = None
        fields = {k: log[k] for k in ("why", "notes") if log.get(k)}
        decision.update(fields)
        return bool(fields)

    async def observe_insight(self, log):
        self.director_calls_log.append({k: log[k] for k in ("logical", "llm_ms", "photo", "fallback", "reject")})
        self.insight = dict(log, connection_gen=self.director_generation(),
                            at_s=max(0, self.budget.ms() - self.offset) / 1000)
        decision = self.awaiting_insight
        if self.join_insight():
            await self.emit("director_insight", **decision)

    async def record_director(self, stage, **values):
        row = dict(at_s=max(0, self.budget.ms() - self.offset) / 1000, connection_gen=self.connection_gen,
                   stage=stage, **values)
        if stage == "decision":
            self.awaiting_insight = row
            self.join_insight()
        self.decisions.append(row)
        await self.emit("director", **row)

    async def finish_attempt(self):
        if self.pending_attempt is not None:
            calls, _ = self.pending_attempt
            self.pending_attempt = None
            await self.record_director("unknown", director_calls=calls)

    async def observe_director(self, task_id, cp):
        d = self.device
        scope = d.sid, task_id, self.director_generation()
        calls = observed_number(cp.get("director_calls"))
        attempt = cp.get("director_attempted_key")
        current = (calls, attempt)
        boundary = cp.get("boundary_id")
        result = cp.get("director_result")
        key = None
        if isinstance(result, dict) and result and (not attempt or result.get("key") == attempt):
            key = (calls, attempt, result.get("key"), result.get("decided_s"))

        if scope != self.director_scope:
            if self.director_scope and self.director_scope[:2] == scope[:2]:
                # Reattach to the stored snapshot without replaying the previous connection.
                self.pending_attempt = None
                self.last_attempt, self.last_result = current, key
            else:
                await self.finish_attempt()
                self.last_attempt = self.last_result = self.last_hold = None
            self.last_boundary = boundary
            self.director_scope = scope

        # A request precedes its result by seconds. Only a new attempt or playback settles a miss.
        if self.pending_attempt == current and key:
            self.pending_attempt = None
        elif current != self.last_attempt or (boundary and boundary != self.last_boundary):
            await self.finish_attempt()
        self.last_boundary = boundary
        hold = director_hold(cp)
        # The countdown is evidence at the boundary, not a new state every poll.
        stable = {k: v for k, v in hold.items() if k != "bookmark_remaining_s"}
        if stable != self.last_hold:
            self.last_hold = stable
            await self.record_director("state", **hold)
        if key:
            if key != self.last_result:
                self.last_result = key
                audio_only = bool(result["audio_only"]) if "audio_only" in result else bool(
                    cp.get("story_only") or cp.get("long_walk") or cp.get("fast_control"))
                await self.record_director("decision", director_calls=calls, audio_only=audio_only,
                                           **director_decision(result))
        elif (calls or attempt) and current != self.last_attempt:
            self.pending_attempt = current
        self.last_attempt = current

        # Notices borrow the closing beat as a placeholder. Only formal beats own a reservation.
        mid, reserved, variant = cp.get("playing_id"), beat_id(cp.get("reserved")), cp.get("variant")
        notice = isinstance(variant, str) and variant.startswith(("farewell", "return_offer", "scope_offer"))
        if (mid and (notice or (mid == boundary and reserved)) and isinstance(variant, str)
                and re.fullmatch(r"(default|visual|delegated|short_closing|opening_continuation|resume_tail|"
                                 r"farewell|return_offer|scope_offer)(_(seam|bridge|arrival)){0,2}", variant)):
            record = next((r for r in reversed(d.history) if r["messageId"] == mid), None)
            if (record and record.get("expert") == "tour" and record.get("playing_at_ms") is not None
                    and record["playEpoch"] != self.last_play):
                self.last_play = record["playEpoch"]
                target = None if notice else reserved
                await self.record_director("started", message_id=mid, reserved=target,
                                           variant=variant, play_epoch=record["playEpoch"],
                                           extended=bool(target and target in self.extended))

    async def observe_scene(self, failure=None):
        task_id, cp = self.tour_root()
        ended = cp.get("ended") is True or cp.get("closing_status") in (
            "finished", "short_finished", "missed", "expired_offline")
        if self.twin and not cp:
            # A checkpoint read can race replacement. Absence alone cannot prove completion.
            return
        if self.twin and cp and not ended:
            await self.twin.observe(task_id, cp)
            if task_id and self.meta.get("method_sha256"):
                self.meta["director_start_observed"] = True
            if cp.get("method_version") not in ("v2.0", "v2.1"):
                return
        if not cp or ended:
            if self.director_scope or (ended and not (self.decisions and self.decisions[-1].get("ended"))):
                await self.finish_attempt()
                self.director_scope = None
                self.insight = self.awaiting_insight = None
                await self.record_director("state", ended=True, closing_status=cp.get("closing_status"), **director_hold({}))
                return
            if ended or self.twin:
                return
        elif cp.get("method_version") in ("v2.0", "v2.1"):
            return await self.observe_director(task_id, cp)
        verdict = cp.get("scene_verdict") or {}
        key = cp.get("scene_probe") or verdict.get("key")
        now = self.budget.ms()
        if key and key != self.probe_key:
            if self.probe_frame:
                await self.finish_probe(self.probe_failure or (
                    "Superseded" if self.probe_match is None else None))
            self.probe_key, self.probe_frame = key, self.latest_photo
            self.pre_reserved = cp.get("reserved")
            self.probe_at = now
            self.probe_failure = self.probe_match = self.probe_beat = self.resolved_at = None
            frame = self.probe_frame
            if frame:
                await self.emit("scene", capture_id=frame["capture_id"], trigger=frame["trigger"],
                                t_s=frame["t_s"], status="probing", **photo_origin(frame))
        if not self.probe_frame:
            return
        beat = cp.get("reserved")
        if key and beat and beat != self.pre_reserved:
            self.probe_beat = beat
        if failure:
            self.probe_failure = failure
        resolved = bool(key) and verdict.get("key") == key
        if resolved and isinstance(verdict.get("matched"), bool):
            self.probe_match = verdict["matched"]
        if self.probe_failure:
            return await self.finish_probe(self.probe_failure)
        if self.probe_match is None:
            if now - self.probe_at >= 8500:
                await self.finish_probe("ProbeTimeout")
            return
        if self.resolved_at is None:
            self.resolved_at = now
        age = now - self.resolved_at
        # stdout and checkpoint writes arrive independently. A failed call also
        # produces matched=false, and the new reservation may follow either one.
        if self.probe_match is False and age < 240:
            return
        if not self.probe_beat and age < 500:
            return
        await self.finish_probe()

    async def cancel_uplinks(self):
        tasks = list(self.uplinks | self.upload_waits)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def upload_delay(self):
        _, jitter, failure = WIFI[self.wifi]
        if self.wifi == "full":
            return 0
        delay = self.radio.uniform(*jitter)
        wait = asyncio.create_task(asyncio.sleep(delay))
        self.upload_waits.add(wait)
        try:
            await wait
        finally:
            self.upload_waits.discard(wait)
        if failure and self.radio.random() < failure:
            raise TimeoutError("模拟弱网上传超时")
        return round(delay * 1000)

    async def end(self, save):
        self.save = save
        if save and self.device and self.device.opened.is_set() and not self.simulated_offline:
            if self.wifi == "full" and not self.upload_waits:
                jobs = [j for j in (self.job, self.photo_job) if j and not j.done()]
                if jobs:
                    await asyncio.wait(jobs, timeout=8)
            # Queue the current speaker's last receipt before freezing the outbound link.
            await self.device.interrupt()
            if self.terminals:
                await asyncio.wait(tuple(self.terminals), timeout=4.5)
        self.session_end_ms = self.budget.ms()
        self.ending = True

    async def cancel_inputs(self, *, disconnected=False):
        sending = self.job if disconnected and self.job and not self.job.done() else None
        key = self.job_key
        if disconnected:
            await self.cancel_uplinks()
            self.sink.retire()
        if self.twin:
            self.twin.reset_stop()
        self.photo_generation += 1
        tasks = []
        if self.photo_job and not self.photo_job.done():
            tasks.append(self.photo_job)
        if self.ambient_job and not self.ambient_job.done():
            tasks.append(self.ambient_job)
        if sending:
            tasks.append(sending)
        for task in tasks:
            task.cancel()
        if self.queued_capture:
            # A task cancelled before its first tick never enters submit's handler.
            self.pending_capture, self.queued_capture = self.queued_capture, None
            await self.expire_capture("已取消")
        else:
            await self.expire_capture("连接中断" if disconnected else "设备不可用")
        if disconnected and self.probe_frame:
            await self.finish_probe("Disconnected")
        if sending:
            await self.emit("warning", key=key, reason="连接中断，本次发送已取消")
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def photo_status(self, frame, status, error=None):
        if status in ("delivered", "failed"):
            frame["result_s"] = max(0, self.budget.ms() - self.offset) / 1000
            result = dict(trigger=frame["trigger"], status=status, t_s=frame.get("t_s", int(frame["result_s"])),
                          elapsed_ms=(frame.get("oss") or {}).get("elapsed_ms"), error=error)
            if frame.get("requestId") is not None:
                result["requestId"] = frame["requestId"]
            self.capture_results.append(result)
        frame.update(status=status, error=error)
        await self.emit("photo.status", key=frame.get("key"), capture_id=frame["capture_id"], trigger=frame["trigger"],
                        t_s=frame.get("t_s", (self.budget.ms() - self.offset) // 1000), status=status,
                        elapsed_ms=(frame.get("oss") or {}).get("elapsed_ms"), error=error,
                        requestId=frame.get("requestId"), **photo_origin(frame))

    async def expire_capture(self, reason):
        if self.pending_capture:
            pending, self.pending_capture = self.pending_capture, None
            self.last_capture = self.previous_capture
            self.stop_yaw, self.rhythm.moved = None, True
            await self.photo_status(pending, "failed", reason)

    async def upload_frame(self, msg, frame, intent=False, local=False):
        trigger = frame["trigger"]
        capture_elapsed_ms = None
        link, generation = self.device.ws, self.photo_generation
        if self.twin and not local:
            capture_elapsed_ms = self.device.exposure_ms(msg["render_age_ms"])
            frame["captureElapsedMs"] = capture_elapsed_ms
        elif not local and self.device.profile == FULL:
            capture_elapsed_ms = self.device.sample_ms()
        if self.budget.would_exceed("oss_uploads"):
            raise LimitReached("oss_uploads")
        if (not intent and not self.photo_ready()) or len(msg["jpeg"]) > 3_000_000:
            raise ValueError("camera unavailable")
        timing = self.device.frame_requests.get(frame.get("requestId")) if self.twin and trigger == "requested" else None
        encode_start = self.budget.ms()
        jpeg = None
        injected = str(msg.get("key")).startswith("inject:")
        use_pack = bool(msg.get("photo_tag")) if injected else trigger in (
            "auto_stop", "auto_turn", "script", "question", "requested", "ambient", "motion")
        if self.photo_pack and not local and use_pack:
            x, y = self.pos["x_m"], self.pos["y_m"]
            zone = next((z["id"] for z in self.venue["zones"] if z["bounds"][0] <= x <= z["bounds"][2]
                         and z["bounds"][1] <= y <= z["bounds"][3]), None)
            seq = self.pack_capture_seq
            self.pack_capture_seq += 1
            jpeg, selected = select_photo(self.photo_pack, zone_id=zone, seq=seq,
                                          route_sha=self.meta.get("planned_route_sha256", ""),
                                          photo_tag=msg.get("photo_tag"))
            if jpeg is None:
                frame["photo_fallback"] = selected
            else:
                frame.update(selected)
        if jpeg is None:
            jpeg = self.jpeg_bytes(msg["jpeg"])
        if timing is not None:
            browser_ms = msg.get("encode_ms")
            if type(browser_ms) is int and 0 <= browser_ms <= timing["capture_wait_ms"]:
                timing["capture_wait_ms"] -= browser_ms
            else:
                browser_ms = 0
            timing.update(encode_ms=browser_ms + self.budget.ms() - encode_start, last_completed_stage="encode")
        # Local originals and on-demand exposures stay in memory. Retain normal synthetic replay stills.
        frame["frame_path"] = ""
        if not local and not (self.twin and (trigger == "requested" or frame.get("image_source") == "real_photo")):
            frame["frame_path"] = f"frames/{len(self.photos):04}.jpg"
            (self.path / frame["frame_path"]).write_bytes(jpeg)
        self.photos.append(frame)
        if local:
            self.meta["vlm_domain"] = "mixed_3d_and_local_photo"
        await self.photo_status(frame, "uploading")
        options = {}
        if timing is not None:
            delay = self.device.v1_faults.get("upload_slow_ms")
            if self.wifi != "full" or delay:
                if timing["network_mode"] != "simulated_network":
                    timing["network_mode"] = "real_oss_with_sim_jitter"
                with stage(timing, "sim_network_delay"):
                    if delay:
                        await asyncio.sleep(delay / 1000)
                    extra_ms = await self.upload_delay()
            else:
                extra_ms = 0
            options.update(timeout_s=self.device.frame_deadline - asyncio.get_running_loop().time(), timings=timing)
        else:
            extra_ms = await self.upload_delay()
        if getattr(self, "oss_pool", None) is not None:
            options["pool"] = self.oss_pool
        url, frame["oss"] = await upload(jpeg, self.sink.login, self.budget, **options)
        if extra_ms:
            frame["oss"]["elapsed_ms"] += extra_ms
        if self.device.ws is not link or ((self.twin or not intent) and (
            not self.photo_ready() or generation != self.photo_generation
        )):
            raise ConnectionError("stale photo")
        return url, capture_elapsed_ms

    async def submit(self, msg, action=None):
        if self.twin and msg.get("jpeg") and msg.get("localPhoto") is not True:
            mode = msg.get("captureMode")
            if mode == "precise":
                mode = "precision"
            if mode not in ("precision", "precisionAuto"):
                mode = "normal"
            msg = dict(msg, captureMode=mode)
            async with self.device.camera("precise" if mode != "normal" else "user") as acquired:
                if not acquired:
                    return await self.emit("warning", key=msg.get("key"), reason="相机占用或未佩戴")
                self.device.user_camera_until_ms = 0
                return await self._submit(msg, action)
        return await self._submit(msg, action)

    async def _submit(self, msg, action=None):
        if asyncio.current_task() is self.photo_job:
            self.queued_capture = None
        key = msg.get("key")
        frame = None
        text = str(msg.get("text", "")).strip()
        local = msg.get("localPhoto") is True
        intent = bool(text or msg.get("withPhoto") or (self.twin and msg.get("jpeg")))
        if msg.get("jpeg") or msg.get("capture_id"):
            cid = msg.get("capture_id") or uuid4().hex
            trigger = msg.get("trigger") or ("local" if local else "question" if intent else "manual")
            frame = dict(capture_id=cid, trigger=trigger, key=key, t_s=max(0, (self.budget.ms() - self.offset) // 1000),
                         image_source="local_photo" if local else "render_3d",
                         capture_stable=None if local or not self.sensor else self.sensor["capture_stable"],
                         oss=None, scene_verdict=None, scene_verdicts=[])
        try:
            if len(text) > 1500 or not self.device.opened.is_set() or (frame and not msg.get("jpeg")):
                raise ValueError("invalid request")
            if intent and self.budget.would_exceed("user_turns"):
                if frame:
                    await self.photo_status(frame, "failed", "提问预算已用完")
                return await self.emit("warning", key=key, reason="提问预算已用完")
            url = capture_elapsed_ms = photo_fallback_reason = None
            if frame:
                try:
                    url, capture_elapsed_ms = await self.upload_frame(msg, frame, intent, local)
                except Exception as first_exc:
                    if intent and text and not isinstance(first_exc, (asyncio.CancelledError, LimitReached, PhotoPackError)):
                        await asyncio.sleep(0.4)
                        try:
                            url, capture_elapsed_ms = await self.upload_frame(msg, frame, intent, local)
                        except Exception as second_exc:
                            if isinstance(second_exc, (asyncio.CancelledError, LimitReached, PhotoPackError)):
                                raise
                            fb_reason = ("模拟弱网上传超时" if str(second_exc) == "模拟弱网上传超时" else "网络请求超时") if isinstance(second_exc, TimeoutError) else ("网络连接异常" if isinstance(second_exc, ConnectionError) else "图片处理或发送异常")
                            photo_fallback_reason = fb_reason
                            await self.photo_status(frame, "failed", fb_reason)
                            await self.emit("warning", key=key, reason="拍照上传失败，已降级纯语音发送 · " + fb_reason, photo_fallback_to_text=True)
                            if action is not None:
                                action["photo_fallback_to_text"] = True
                            frame = url = capture_elapsed_ms = None
                    else:
                        raise
            if intent:
                trial = None
                if msg.get("asr_profile"):
                    event = self.walk.scripted_event(key)
                    index = msg.get("event_index")
                    if (not event or event["kind"] != "user_question" or key != f"pilot:{index}"
                            or event.get("asr_profile") != msg["asr_profile"] or event["text"].strip() != text):
                        raise ValueError("invalid scripted question")
                    trial = degrade(text, msg["asr_profile"], self.walk.fields["planned_route_sha256"], index)
                    text = trial["sent"]
                self.sink.warm()
                options = {}
                if self.twin and frame and local:
                    options["historical"] = True
                elif self.twin and frame:
                    options.update(capture_id=cid, capture_mode=msg.get("captureMode", "normal"))
                rid = (await self.device.ask(text, url, capture_elapsed_ms=capture_elapsed_ms, **options)
                       if frame else await self.device.ask(text))
                if action is not None:
                    action["requestId"] = rid
                    if trial:
                        action["asr"] = trial
                if frame and self.track in TWIN_TARGETS and not (self.twin and local):
                    self.latest_photo = frame
            elif url:
                if not await self.device.photo(url, capture_elapsed_ms=capture_elapsed_ms):
                    raise ConnectionError()
                self.latest_photo = frame
                rid = None
            else:
                raise ValueError("empty")
            if frame:
                if rid and str(key).startswith("inject:"):
                    frame["requestId"] = rid
                await self.photo_status(frame, "delivered")
            if key or intent:
                await self.emit("sent", key=key, requestId=rid, ms=self.budget.ms(), text=text,
                                photo_fallback_to_text=bool(photo_fallback_reason), reason=photo_fallback_reason or "")
        except asyncio.CancelledError:
            if frame and frame.get("status") in (None, "uploading"):
                if frame["trigger"] in ("auto_stop", "auto_turn"):
                    self.last_capture = self.previous_capture
                    self.stop_yaw, self.rhythm.moved = None, True
                await self.photo_status(frame, "failed", "已取消")
            raise
        except Exception as exc:
            if isinstance(exc, TimeoutError):
                reason = "模拟弱网上传超时" if str(exc) == "模拟弱网上传超时" else "网络请求超时"
            elif isinstance(exc, LimitReached):
                reason = "本次实走用量已达上限"
            elif isinstance(exc, PhotoPackError):
                reason = str(exc)
            elif isinstance(exc, ConnectionError):
                reason = "网络连接异常"
            else:
                reason = "图片处理或发送异常"
            if frame:
                if frame["trigger"] in ("auto_stop", "auto_turn"):
                    self.stop_yaw, self.rhythm.moved = None, True
                await self.photo_status(frame, "failed", reason)
            if not frame or frame["trigger"] not in ("auto_stop", "auto_turn"):
                await self.emit("warning", key=key, reason="发送失败 · " + reason)

    async def receive_photo(self, msg):
        cid, trigger = msg.get("capture_id"), msg.get("trigger")
        if not isinstance(cid, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,96}", cid):
            raise ValueError("capture_id")
        if self.twin and trigger in ("motion", "ambient", "requested"):
            return self.twin.receive(msg)
        info = dict(capture_id=cid, trigger=trigger)
        if trigger in ("auto_stop", "auto_turn"):
            if self.twin or not self.auto_capture or self.pending_capture != info:
                return
            if not self.photo_ready():
                return await self.expire_capture("相机不可用")
            if not msg.get("jpeg"):
                # A lost WebGL context can persist. Keep the 12 s retry interval.
                self.pending_capture = self.stop_yaw = None
                self.rhythm.moved = True
                return await self.photo_status(info, "failed", "相机不可用")
            if not self.sensor["capture_stable"] or self.mirror.evidence:
                return await self.expire_capture("已离开稳态")
            if self.photo_job and not self.photo_job.done():
                return await self.expire_capture("另一张图片正在上传")
            self.queued_capture, self.pending_capture = self.pending_capture, None
        elif trigger not in ("manual", "local", "script"):
            raise ValueError("trigger")
        info["key"] = msg.get("key")
        if not msg.get("jpeg") or not self.photo_ready():
            return await self.photo_status(info, "failed", "相机不可用")
        if self.photo_job and not self.photo_job.done():
            return await self.photo_status(info, "failed", "另一张图片正在上传")
        self.photo_job = asyncio.create_task(self.submit(dict(
            **info, jpeg=msg["jpeg"], localPhoto=trigger == "local", photo_tag=msg.get("photo_tag"),
            render_age_ms=msg.get("render_age_ms"), captureMode=msg.get("captureMode")
        )))

    def ambient_fragment(self, msg):
        fid = msg.get("fragment_id")
        if fid is None and not msg.get("scripted"):
            fid = MANUAL_FRAGMENTS.get(msg.get("text"))
        if not isinstance(fid, str) or fid not in AMBIENT_FRAGMENTS:
            raise ValueError("invalid ambient fragment")
        if msg.get("scripted"):
            event = self.walk.scripted_event(msg.get("key"))
            if not event or event["kind"] != "ambient_bleed" or event.get("fragment_id") != fid:
                raise ValueError("ambient script mismatch")
        return fid

    async def acoustic_event(self, msg):
        """Device-side observation. Only nonempty ASR bleed enters the Agent protocol."""
        kind = msg["type"]
        ms = self.budget.ms()
        event = dict(
            kind=kind,
            t_s=max(0, (ms - self.offset) // 1000),
            ms=ms,
            level=self.noise,
            trigger="periodic" if msg.get("periodic") else "manual",
        )
        if kind == "vad_false_trigger":
            event.update(
                text="",
                contract="sim.asr.vad_false_trigger",
                status="local",
                idle_reset_ms=ms,
                detail="咳嗽误触发 · 空转写，端侧退场，模拟启发计时重置",
            )
        else:
            fid = self.ambient_fragment(msg)
            text = AMBIENT_FRAGMENTS[fid]
            scripted = msg.get("scripted") is True
            event.update(text=text, status="skipped", fragment_id=fid, key=msg.get("key"), scripted=scripted)
            if scripted:
                event["trigger"] = "script"
            if self.budget.would_exceed("user_turns"):
                reason = "提问预算已用完"
            elif any(self.blocked.values()):
                reason = "摘镜/后台未收音"
            elif not self.device.opened.is_set():
                reason = "Agent 断连"
            elif self.job and self.job is not asyncio.current_task() and not self.job.done():
                reason = "正在发送用户输入"
            elif self.ambient_job and self.ambient_job is not asyncio.current_task() and not self.ambient_job.done():
                reason = "上一段串音仍在发送"
            else:
                try:
                    owner = self.device.owner
                    rid = await self.device.ask(text)
                except LimitReached:
                    reason = "实走预算已到上限"
                except ConnectionError:
                    event["status"] = "failed"
                    reason = "发送失败"
                else:
                    event.update(status="sent", requestId=rid)
                    if owner:
                        event["interrupted_message_id"] = owner["messageId"]
                    reason = "已发送，待观察"
            event["detail"] = f"路人串音 · {text} · {reason}"
            if scripted:
                status = "executed" if event["status"] == "sent" else event["status"]
                self.walk.receipt(event["key"], status, event.get("requestId"), acoustic=True)
        self.acoustics.append(event)
        append_json(self.device.wire, dict(ms=ms, direction="local", acoustic=event))
        await self.emit("acoustic", event=event)

    async def handle(self, msg):
        kind = msg["type"]
        d = self.device
        if (self.walk.automatic
                and kind in ("submit", "photo_upload", "stop", "network", "background", "unworn", "camera_user",
                             "ambient_asr_bleed", "vad_false_trigger", "wear_toggle", "gps_stale_replay",
                             "stray_hall_beacon", "camera_fault", "on_demand_capture", "motion_auto_recog",
                             "stop_while_speaking", "signal", "voice", "noise", "auto_capture")):
            source, key = msg.get("source"), msg.get("key")
            scripted = source == "pilot" and (
                self.walk.scripted_event(key) is not None or (kind == "submit" and key == "opening"))
            automatic = source == "auto_system" and (
                (kind == "network" and self.simulated_offline)
                or (kind in ("background", "unworn") and msg.get("value") is False)
                or (kind == "photo_upload" and msg.get("trigger") not in ("manual", "local", "script")))
            registered = self.allow_live_inject and isinstance(key, str) and key.startswith("inject:") and any(
                key == row["key"] or (row["kind"] == "wear_toggle" and key == row["key"] + ":restore")
                for row in self.injected_actions)
            if not scripted and not automatic and not registered:
                self.meta.setdefault("manual_interventions", []).append(dict(ms=self.budget.ms(), type=kind))
        if self.twin and kind in self.twin.controls:
            return await self.twin.control(msg)
        if kind == "snapshot.reply":
            future = self.snapshots.get(msg.get("snapshot_id"))
            if future and not future.done():
                raw = msg.get("jpeg")
                try:
                    future.set_result(self.jpeg_bytes(raw) if isinstance(raw, str) and len(raw) <= 3_000_000 else None)
                except (HTTPException, ValueError):
                    future.set_result(None)
            return
        if kind == "inject.ack":
            live_inject.acknowledge(self, msg)
            return
        if kind == "pilot":
            if self.twin and msg.get("phase") == "READY":
                msg = dict(msg, arrival_at_s=self.twin.at_s())
            self.walk.progress(msg)
            t = msg.get("route_t_s")
            if self.walk.automatic and type(t) in (int, float) and 0 <= t <= self.walk.fields["planned_route"]["duration_s"]:
                self.route_t_s = t
            if isinstance(msg.get("active_overrides"), dict):
                self.active_overrides = msg["active_overrides"]
            return
        if (kind in ("signal", "voice", "noise", "auto_capture")
                and (getattr(self, "meta", None) or {}).get("case_sha256")):
            return
        if kind == "signal":
            ble, wifi = msg.get("ble", self.scanner.level), msg.get("wifi", self.wifi)
            if (not ({"ble", "wifi"} & msg.keys()) or not isinstance(ble, str) or not isinstance(wifi, str)
                    or ble not in Scanner.LEVELS or wifi not in WIFI):
                raise ValueError("signal")
            if (ble, wifi) != (self.scanner.level, self.wifi):
                self.scanner.set_signal_level(ble)
                self.wifi = wifi
                self.actions.append(dict(ms=self.budget.ms(), type="signal", ble=ble, wifi=wifi))
            await self.emit("signal", ble=ble, wifi=wifi)
            return
        if (kind == "ambient_asr_bleed" and (self.wifi != "full" or self.uplinks)
                and (not self.job or self.job.done())):
            self.ambient_fragment(msg)  # Validate before handing off to a background task.
            if self.ambient_job and not self.ambient_job.done():
                if msg.get("scripted"):
                    return await self.acoustic_event(msg)
                await self.emit("warning", key=msg.get("key"), trigger=kind, reason="上一段串音仍在发送")
                return
            self.ambient_job = asyncio.create_task(self.acoustic_event(msg))
            return
        if kind in ("vad_false_trigger", "ambient_asr_bleed"):
            await self.acoustic_event(msg)
            return
        if kind in ("voice", "noise"):
            value = msg["value"]
            if kind == "voice" and value in VOICES:
                self.voice = value
                self.sink.warm()
            elif kind == "noise" and value in ("quiet", "hall", "peak"):
                self.noise = value
            else:
                raise ValueError("sound settings")
        if kind in ("network", "stop", "background", "unworn", "submit", "noise", "voice"):
            self.actions.append(
                dict(ms=self.budget.ms(), type=kind, key=msg.get("key"), value=msg.get("value"))
            )
        if kind == "pose":
            if self.twin and not self.rows:
                return
            target = pose(msg["pose"])
            self.record_lighting(msg["pose"])
            if self.walk.automatic:
                now = time.monotonic()
                if self.rows:
                    f = self.walk.fidelity
                    f["max_pose_gap_ms"] = max(f["max_pose_gap_ms"], round((now - self.walk.last_pose) * 1000))
                self.walk.last_pose = now
            # Spread one browser sample over its measured interval, starting from
            # the current interpolated orientation even if the next pose is early.
            ms = self.budget.ms() - self.offset
            if self.rows or self.sensor:
                current = self.sensor_pose(ms)
                self.angle_from = current["yaw_deg"], current["pitch_deg"]
                self.pose_span = min(400, max(200, ms - self.pose_ms))
                self.pose_ms = ms
            xy = target["x_m"], target["y_m"]
            prev_x, prev_y = self.last_pos_xy
            step_m = math.hypot(xy[0] - prev_x, xy[1] - prev_y)
            # The browser only starts transmitting after the online notification.
            # Returning to a nearby entrance by shortcut is not walking, even within 25 m.
            if step_m <= 25.0 and msg.get("repositioned") is not True:
                self.distance += step_m
            else:
                self.repositioned = True
                if self.twin:
                    d.walk.interrupt()
                    self.twin.reset_stop()
            self.last_pos_xy = xy
            self.pos = target
        elif kind == "auto_capture":
            self.auto_capture = self.profile in (FULL, V1) and msg.get("value") is True
            if self.twin and not self.auto_capture and d.camera_priority == "ambient":
                d.camera_task.cancel()
            if not self.auto_capture:
                await self.expire_capture("已关闭自动拍图")
        elif kind == "photo_upload":
            await self.receive_photo(msg)
        elif kind == "submit":
            if msg.get("jpeg") and not (str(msg.get("text", "")).strip() or msg.get("withPhoto")):
                await self.receive_photo(dict(msg, capture_id=msg.get("capture_id") or uuid4().hex,
                                              trigger="local" if msg.get("localPhoto") else "manual"))
            elif self.job and not self.job.done():
                await self.emit("warning", key=msg.get("key"), reason="上一次发送尚未完成")
            else:
                self.job_key = msg.get("key")
                self.job = asyncio.create_task(self.submit(msg, self.actions[-1]))
        elif kind == "network":
            if d.stopped:
                await self.emit("warning", key=msg.get("key"), reason="会话已终止，需重新启动")
                return
            self.simulated_offline = d.opened.is_set() and not self.simulated_offline
            self.actions[-1]["offline"] = self.simulated_offline
            if self.simulated_offline and self.rows:
                second = (self.actions[-1]["ms"] - self.offset) // 1000
                if second == self.rows[-1]["t_s"]:
                    self.rows[-1]["connected"] = False
                elif second > self.rows[-1]["t_s"]:
                    self.rows.append(dict(t_s=second, pos=self.pos, connected=False))
            link, self.link = self.link, None
            if link:
                link.cancel()
            await self.cancel_inputs(disconnected=True)
            if link:
                await asyncio.gather(link, return_exceptions=True)
            if not self.simulated_offline:
                d.disconnect_reason = None
                self.link = asyncio.create_task(d.run())
                self.sink.warm()
            self.walk.receipt(msg.get("key"), "executed" if self.simulated_offline else "failed")
        elif kind in self.blocked:
            value = msg.get("value", not self.blocked[kind])
            if not isinstance(value, bool):
                raise ValueError("device state")
            self.actions[-1]["value"] = self.blocked[kind] = value
            if self.twin:
                if kind == "unworn":
                    if value:
                        await d.interrupt()
                    await d.set_wearing(not value)
                elif value:
                    await d.cancel_camera("busy", "application_background")
            if self.blocked[kind]:
                self.sink.retire()
                await self.cancel_inputs()
                if not self.twin or kind != "unworn":
                    await d.interrupt()
            await self.emit("device", blocked=self.blocked, key=msg.get("key"))
        elif kind == "stop":
            active, action = bool(d.owner), self.actions[-1]
            await d.interrupt()
            if self.twin:
                action["empty_stop_sent"] = await d.empty_stop()
            await self.emit("stopped", active=active, key=msg.get("key"))
        elif kind == "set_lang":
            lang_val = str(msg.get("lang", "")).strip().lower()
            if lang_val in ("en", "zh"):
                self.lang = lang_val
                if d.opened.is_set() and d.ws is not None:
                    await d.send(
                        "user.event",
                        dict(requestId=uuid4().hex, origin="ui_lang", scene="control", text=f"lang:{lang_val}"),
                    )
        elif kind.startswith("audio."):
            await self.sink.event(msg)

    @property
    def last_pose_monotonic(self):
        return self.walk.last_pose

    async def run(self):
        self.path.mkdir(mode=0o700)
        for name in ("frames", "audio"):
            (self.path / name).mkdir()
        (self.path / "wire_real.jsonl").touch()
        launch = {"on_spawn": self.batch.harness_started} if self.batch else {}
        async with (agent(self.track, self.path, self.order, APK, self.meta,
                          agent_ws=self.agent_ws, lang=self.lang,
                          venue_id=self.venue["venue_id"], **launch) as (url, login),
                    upload_session() as self.oss_pool):
            self.meta.update(
                address=url,
                apkVersion=APK,
                device_profile=self.profile,
                budget={k: v for k, v in vars(self.budget).items() if k.startswith("max_")},
            )
            self.sink = BrowserSink(self, login)
            if self.track in TWIN_TARGETS:
                self.sink.tts.pronunciation_dict = tour_pronunciation(self.path)
                self.meta["pronunciation_count"] = len(self.sink.tts.pronunciation_dict)
            d = self.device = StudioDevice(
                url,
                self.order,
                self.meta["deviceSn"],
                APK,
                self.sink,
                self.budget,
                self.path,
                self.profile,
                token=login,
            )
            if self.twin:
                self.twin.attach(d)
            await self.emit("ready", track=self.track, beat_titles=self.titles, address=url, order=self.order,
                            agent_head=self.meta.get("agent_head"))
            self.meta["transport"] = d.transport
            self.link = asyncio.create_task(d.run())
            self.sink.warm()
            sensors = asyncio.create_task(self.sensors())
            monitor = asyncio.create_task(self.monitor())
            try:
                done, _ = await asyncio.wait((monitor, sensors), return_when=asyncio.FIRST_COMPLETED)
                if sensors in done:
                    await sensors
                await monitor
            finally:
                self.session_end_ms = self.session_end_ms or self.budget.ms()
                self.ending = True
                tasks = [t for t in (sensors, monitor, self.job, self.photo_job, self.ambient_job) if t]
                if self.twin and self.twin.job:
                    tasks.append(self.twin.job)
                for t in tasks:
                    t.cancel()
                try:
                    await self.cancel_uplinks()
                    await d.close()
                    if self.link:
                        self.link.cancel()
                        tasks.append(self.link)
                    await asyncio.gather(*tasks, return_exceptions=True)
                finally:
                    await self.sink.close()

    def publish(self, runs):
        # Export only public evidence, never the child process's private data directory.
        key = "live_" + self.id
        out = runs / key
        out.mkdir(parents=True, mode=0o700)
        for name in ("frames", "audio"):
            shutil.copytree(self.path / name, out / name)
        for name in ("proxy_audit.jsonl", "agent.jsonl"):
            (self.path / name).touch()
            shutil.copyfile(self.path / name, out / name)
        if self.twin:
            (self.path / "ble_windows.jsonl").touch()
            shutil.copyfile(self.path / "ble_windows.jsonl", out / "ble_windows.jsonl")
            self.meta.update(ble_windows="ble_windows.jsonl", ble_stats=ble_stats(self.ble_windows))
            self.twin.summarize_start()
        for decision in self.decisions:
            append_json(out / "decisions.jsonl", decision)
        texts, slices = {}, []
        foreground_requests = []
        with self.device.wire.open() as wire:
            for line in wire:
                row = json.loads(line)
                row["t_s"] = max(0, (row["ms"] - self.offset) // 1000)
                append_json(out / "wire_real.jsonl", public(row))
                f = row.get("frame", {})
                payload = f.get("payload") or {}
                if f.get("type") == "user.event" and payload.get("requestId"):
                    foreground_requests.append((row["ms"], payload["requestId"],
                                                "recognition" if payload.get("scene") == "stop" else "question"))
                if f.get("type") == "presentation.command":
                    texts[f["messageId"]] = f["payload"].get("text", "")
        for r in self.device.history:
            if r["playing_at_ms"] is None or r.get("ended_at_ms") is None or not r.get("mp3"):
                continue
            start = max(0, (r["playing_at_ms"] - self.offset) / 1000)
            end = (r["ended_at_ms"] - self.offset) / 1000
            slices.append(dict(start_s=start, end_s=end, path=r["mp3"], source_type="builtin_wav"))
            for row in self.rows:
                if row["t_s"] < end and row["t_s"] + 1 > start:
                    row["speech_progress"] = dict(
                        message_id=r["messageId"], played_s=max(0, row["t_s"] - start), planned_s=max(1.0, end - start)
                    )
                    row["heard"] = dict(
                        text=texts.get(r["messageId"], ""),
                        message_id=r["messageId"],
                        source={"tour": "导览", "proactive_guide": "蓝牙"}.get(r["expert"], "问答"),
                    )
        for event in self.acoustics:
            if event.get("requestId"):
                matches = [r for r in self.device.history if r["requestId"] == event["requestId"]]
                event["presentations"] = [r["messageId"] for r in matches]
                event["started"] = any(r["playing_at_ms"] is not None for r in matches)
                outcome = "未见播报指令"
                if matches:
                    outcome = "已起播" if event["started"] else "收到指令，未起播"
                event["detail"] = event["detail"].replace("待观察", outcome)
            self.rows[min(event["t_s"], len(self.rows) - 1)].setdefault("acoustic_events", []).append(event)
        for row in self.rows:
            second = row["t_s"]
            append_json(out / "motion_telemetry.jsonl", dict(self.telemetry.get(second, {}), t_s=second))
            append_json(out / "trace.jsonl", row)
        points = [
            dict(t_s=row["t_s"], **{k: v for k, v in row["pos"].items() if k != "true_speed_mps"})
            for row in self.rows
        ]
        duration = points[-1]["t_s"] + 1
        points.append(dict(points[-1], t_s=duration))
        closing_status = next((d.get("closing_status") for d in reversed(self.decisions)
                               if d.get("stage") == "state"), None)
        self.walk.finish(closing_status, twin_config=self.meta["config"] if self.twin else None,
                         decisions=self.decisions, elapsed_s=duration,
                         route_t_s=self.route_t_s if any(a["kind"] == "pace_scale" and a["status"] == "executed"
                                                         for a in self.injected_actions) else None)
        self.meta.update(self.walk.fields)
        if self.twin:
            self.twin.reconcile_stray_lookups()
        if (self.venue["venue_id"] == "pit1" and not self.meta.get("case_sha256")
                and (not self.walk.automatic or self.meta["takeover_at_s"] is not None)):
            self.meta.setdefault("scene_version", "pit1_s25")
            self.meta.update(crowd_seed=4613, gait_version="manual_s25")
        counts = {source: sum(f.get("image_source") == source for f in self.photos)
                  for source in ("render_3d", "real_photo", "local_photo")}
        self.meta["image_sources"] = counts
        self.meta["vlm_domain"] = ("mixed_3d_and_real_photo_pack" if counts["real_photo"] else
                                   "mixed_3d_and_local_photo" if counts["local_photo"] else "3d_render_no_ref")
        title = "实走 · " + self.venue["name"]
        if self.walk.automatic:
            label = "后台批测" if self.meta["control_mode"] == "autopilot_background" else "自动测试"
            plan = self.meta["planned_route"]
            if self.meta.get("case_sha256"):
                title = f"{label} · {plan['title']}"
            else:
                title = f"{label} · {self.venue['name']} · {plan['duration_s'] / 60:g}分钟"
        route = dict(
            schema_version="tour_sim.route.v1",
            title=title,
            route_id=key,
            venue_id=self.venue["venue_id"],
            duration_s=duration,
            waypoints=points,
            task_profile={},
            events=[],
            crowd_agents=[],
        )
        self.meta.update(
            run_id=key,
            route=route,
            used=self.budget.used,
            playback=self.device.history,
            beacons=[b.model_dump() for b in self.beacons],
            beat_titles=self.titles,
            perception_events=self.perception_events,
            director_calls_log=self.director_calls_log if self.track in TWIN_TARGETS else None,
            distance_m=self.distance,
            capture_results=self.capture_results,
            warning_count=self.warning_count,
            duration_s=duration,
            offset_ms=self.offset,
            reconnects=self.reconnects,
            signal=dict(ble=self.scanner.level, wifi=self.wifi),
            actions=self.actions, injected_actions=self.injected_actions, allow_live_inject=self.allow_live_inject,
            pending_reports=len(self.device.pending),
            stop_reason=self.budget.reason,
        )
        summary = dict(audio_slices=slices, anomalies=self.acoustics, anomalies_scope="acoustic_only")
        if self.twin:
            requests = self.device.frame_requests
            for event in self.decisions + [json.loads(line) for line in (out / "agent.jsonl").read_text().splitlines() if line]:
                if (request := requests.get(event.get("requestId"))) is not None:
                    for field in FRAME_STAMPS:
                        if type(event.get(field)) is int:
                            request[field] = event[field]
            path = out / "frame_requests.jsonl"
            path.touch()
            for request in self.device.frame_downlinks:
                append_json(path, request)
            self.twin.summarize_frames()
            elapsed = max(0, (self.session_end_ms - self.offset) / 1000) if self.session_end_ms is not None else duration
            reports = pacing.studio_reports(self.meta, self.decisions, requests.values(), self.rows, elapsed, foreground_requests)
            summary.update(reports)
            self.meta.update(reports, frame_requests=path.name)
        for name, data in (
            ("frames/index.json", self.photos),
            ("summary.json", summary),
            ("manifest.json", self.meta),
        ):
            (out / name).write_text(json.dumps(redact(data), ensure_ascii=False))
        return key


async def serve_walk(s, runs):
    """Keep the launch lock through teardown and publication, including lost browser connections."""
    task = asyncio.create_task(s.run())
    stop = asyncio.create_task(s.stop_requested.wait())
    receive = None
    key = None
    try:
        while True:
            receive = asyncio.create_task(s.ws.receive_json())
            done, _ = await asyncio.wait((receive, task, stop), return_when=asyncio.FIRST_COMPLETED)
            if stop in done:
                await s.end(True)
                break
            if task in done:
                task.result()
                s.walk.reason = s.walk.reason or "session_terminated"
                break
            msg = receive.result()
            if msg["type"] == "end":
                await s.end(msg.get("save") is True or s.walk.automatic)
                reason = msg.get("end_reason")
                s.walk.reason = s.walk.reason or (reason if s.walk.automatic and reason in END_REASONS else "manual_stop")
                break
            if s.device or msg["type"] == "pilot":
                try:
                    await s.handle(msg)
                except (ValueError, TypeError, KeyError):
                    await s.emit("warning", key=msg.get("key"), reason="请检查实走参数")
    except (WebSocketDisconnect, ConnectionError) as exc:
        if s.batch and getattr(exc, "code", None) == 1012:
            s.batch.stopping = s.batch.shutting_down = True
        s.walk.reason = s.walk.reason or "ws_disconnect"
        raise
    except asyncio.CancelledError:
        s.walk.reason = s.walk.reason or "cancelled"
        raise
    except Exception:
        s.walk.reason = s.walk.reason or "fatal"
        raise
    finally:
        if receive:
            receive.cancel()
        stop.cancel()
        task.cancel()
        await asyncio.gather(task, stop, *([receive] if receive else []), return_exceptions=True)
        for key in list(s.pending_injections):
            live_inject.acknowledge(s, dict(inject_id=key, status="failed", reason="行程结束前未收到回执"))
        if s.rows and (s.walk.automatic or s.save):
            key = await asyncio.to_thread(s.publish, runs)
            if s.batch:
                s.batch.published(s.meta, key)
    return key


def install(app, runs, venues, jpeg_bytes):
    sessions = {}
    live_inject.install(app, sessions)
    ownership = app.state.walk_ownership = WalkOwnership()

    @app.get("/api/studio/beat-titles")
    async def titles(track: str = "demo"):
        return beat_titles(track)

    @app.get("/api/studio/tts/{session_id}/{play_id}.{ext}")
    async def tts(session_id: str, play_id: str, ext: str):
        s = sessions.get(session_id)
        if not s or not s.sink:
            raise HTTPException(404)
        return s.sink.stream(play_id)

    @app.websocket("/api/studio/live/ws")
    async def live(ws: WebSocket):
        if ws.headers.get("origin") != "http://" + ws.headers["host"]:
            await ws.close(code=1008)
            return
        await ws.accept()
        try:
            start = await ws.receive_json()
            if start.get("type") != "start":
                raise ValueError("start")
            LOGS.mkdir(exist_ok=True, parents=True)
            with (LOGS / "active.lock").open("a") as lock:
                if not try_lock_exclusive(lock):
                    raise BlockingIOError("active.lock busy")
                frozen = await asyncio.to_thread(validate_case_start, start, runs.parent, app.state.studio_boot_id)
                s = Session(ws, start, venues, jpeg_bytes, ownership, photo_root=runs.parent / "photo_packs",
                            frozen=frozen)
                if s.meta["batch_id"]:
                    s.batch = app.state.batch
                    s.batch.attach(s)
                sessions[s.id] = s
                try:
                    key = await serve_walk(s, runs)
                finally:
                    sessions.pop(s.id, None)
                    if s.batch:
                        s.batch.detach(s)
            await s.emit("closed", run_id=key, end_reason=s.walk.reason)
        except WebSocketDisconnect:
            return
        except Exception as exc:
            if isinstance(exc, BlockingIOError):
                reason = "Another live session is already active (active.lock busy) / 已有实走会话正在运行"
            elif isinstance(exc, (PhotoPackError, cases.Problem)):
                reason = str(exc)
            elif isinstance(exc, LaunchDenied) and str(exc) == "custom_ws_url_required":
                reason = "Please enter an Agent WebSocket URL (e.g. ws://127.0.0.1:8790/api/evorealm/v1/realtime/ws) / 请填写外部 Agent WebSocket 地址"
            elif isinstance(exc, ValueError) and "unapproved Agent address" in str(exc):
                reason = "Invalid or unapproved Agent WebSocket URL (use ws://127.0.0.1:<port>/path, or add remote wss:// host to EVOREALM_ALLOWED_WS_HOSTS) / Agent WebSocket 地址不合法或未加入白名单"
            elif isinstance(exc, ConnectionError) and "Agent WebSocket unreachable" in str(exc):
                reason = f"{exc} — make sure your Agent server is running / 无法连接外部 Agent 服务，请确认该端口已启动"
            elif isinstance(exc, HandshakeRejected):
                reason = f"Agent WebSocket rejected handshake (HTTP {exc.status}) — check your endpoint path / 外部 Agent 握手被拒（HTTP {exc.status}），请检查 WebSocket 路径"
            else:
                reason = f"Session failed to start ({type(exc).__name__}: {exc}) / 实走启动失败，请检查配置"
            await ws.send_json(dict(type="fatal", reason=reason))
        await ws.close()
