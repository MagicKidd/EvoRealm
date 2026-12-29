"""Device-side protocol only. No imports from the Agent or the offline simulator."""

from __future__ import annotations

import asyncio
from collections import deque
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import math
import re
import time
from urllib.parse import urlencode, urlsplit
from uuid import uuid4

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from .walk_meter_sim import WalkMeterSim

LIVE = "glasses_v10_live"
FULL = "glasses_stage2_full"
V1 = "glasses_v1_digital_twin"
CAPABILITIES = ["playbackLifecycleV1", "localStopV1", "singleSpeakerV1", "motionV1", "bleWindowV1"]
CAPABILITIES_V1 = [*CAPABILITIES, "walkV1", "photoClockV1", "singleFrameV1"]
CAMERA_PRIORITY = {"user": 4, "precise": 3, "motion": 2, "requested": 1, "ambient": 1}
MOTIONS = {"STOPPED", "SLOW_WALK", "NORMAL_WALK", "FAST_WALK"}
SECRET = re.compile(
    r"token|authorization|secret|password|signature|credential|policy|accesskey|apikey|cookie|^sts|privatekey",
    re.I,
)


def redact(value):
    if isinstance(value, dict):
        return {
            k: v if (k == "sts_ms" and type(v) is int or k == "sts_cache_hit" and type(v) is bool
                     or k in ("sts_ms", "sts_cache_hit") and v is None)
            else "[redacted]" if k in ("imageUrl", "image_url", "fileUrl", "jpeg", "base64") or SECRET.search(
                re.sub(r"[^a-zA-Z]", "", k)) else redact(v)
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [redact(v) for v in value]
    if isinstance(value, str):
        value = re.sub(r'(?i)(https?://[^\s?"<>]+)\?[^\s"<>]+', r"\1?[redacted]", value)
        value = re.sub(r"(?i)\b(?:Bearer|Basic)\s+[^\s,;\"']+", "[redacted]", value)
        # Keep compound credential names (ttsToken, access_token), but not "artists:".
        if re.search(
            r"(?i)(?:token|authorization|secret|password|signature|credential|access[_-]?key|api[_-]?key|policy|\bsts)\b[\"']?\s*[:=]",
            value,
        ):
            return "[redacted]"
    return value


def append_json(path, data):
    with path.open("a", encoding="utf8") as out:
        print(json.dumps(redact(data), ensure_ascii=False, allow_nan=False), file=out)


class DirectConnect(connect):
    """Don't let HTTP redirects escape the allowlist or forward credentials."""

    def process_redirect(self, exc):
        return exc


def _allowed_ws_hosts() -> set[str]:
    import os
    raw = os.environ.get("EVOREALM_ALLOWED_WS_HOSTS", "")
    return {h.strip().lower() for h in raw.split(",") if h.strip()}


def transport(url):
    import os
    u = urlsplit(url)
    host = (u.hostname or "").lower()
    local = host in ("localhost", "127.0.0.1")
    allowed = _allowed_ws_hosts()
    if (
        u.username is not None
        or u.fragment
        or u.query
        or not host
        or u.netloc.lower() != f"{host}" + (f":{u.port}" if u.port else "")
        or not (local or host in allowed)
    ):
        raise ValueError("unapproved Agent address")
    if local and u.scheme == "ws":
        return "ws_local_plaintext"
    if u.scheme == "ws" and os.environ.get("EVOREALM_ALLOW_PLAINTEXT_WS") == "1":
        return "ws_plaintext"
    if u.scheme != "wss":
        raise ValueError("wss required")
    return "wss"


class HandshakeRejected(ConnectionError):
    def __init__(self, status):
        self.status = status
        super().__init__(f"WS handshake rejected (HTTP {status})")


class LimitReached(RuntimeError):
    pass


@dataclass
class Budget:
    max_user_turns: int | None = 2
    max_oss_uploads: int | None = 0
    max_tts_chars: int | None = 1200
    max_wall_s: float | None = 180
    started: float = field(default_factory=time.monotonic, init=False)
    used: dict = field(default_factory=lambda: dict(user_turns=0, oss_uploads=0, tts_chars=0), init=False)
    reason: str = field(default="", init=False)
    stop: asyncio.Event = field(default_factory=asyncio.Event, init=False)

    def __post_init__(self):
        if (self.max_wall_s is not None and not 0 < self.max_wall_s <= 420) or any(
            n is not None and (type(n) is not int or n < 0)
            for n in (self.max_user_turns, self.max_oss_uploads, self.max_tts_chars)
        ):
            raise ValueError("invalid budget")

    def ms(self):
        return round((time.monotonic() - self.started) * 1000)

    def would_exceed(self, key, count=1):
        limit = getattr(self, "max_" + key)
        return limit is not None and self.used[key] + count > limit

    def charge(self, key, count=1):
        if self.max_wall_s is not None and time.monotonic() - self.started >= self.max_wall_s:
            self.reason = "wall_s"
        if self.reason or self.would_exceed(key, count):
            self.reason = self.reason or key
            self.stop.set()
            raise LimitReached(self.reason)
        self.used[key] += count


class RealWsDevice:
    """One connection reader, one playback owner. sink.play(text, record, progress)
    must await progress(cumulative_pcm_seconds) while consuming real audio, and
    return only at actual end. Cancellation revokes ownership before any await.
    """

    START_S, STALL_S = 15, 10

    def __init__(self, url, order, device, apk, sink, budget, directory, profile=LIVE, token="", *,
                 head_yaw_enabled: bool = False, real_glasses_phase_only: bool = False):
        self.transport = transport(url)
        if profile not in (LIVE, FULL, V1) or not apk.strip() or not order or not device:
            raise ValueError("invalid profile or identity")
        self.url, self.order, self.device, self.apk = url, order, device, apk
        self.profile, self.sink, self.budget = profile, sink, budget
        self.head_yaw_enabled = head_yaw_enabled
        self.real_glasses_phase_only = bool(real_glasses_phase_only)
        self._token = token
        self.wire = directory / "wire_real.jsonl"
        self.ws = None
        self.sid = ""
        self.opened = asyncio.Event()
        self.stopped = False
        self.boot = uuid4().hex
        self.scan_seq = self.motion_seq = self.epoch = 0
        self.last_sample_ms = -1
        self.disconnect_reason = None
        self.signature = None
        self.last_scan = -math.inf
        self.busy = False
        self.request = None
        self.request_deadline = 0
        self.owner = None
        self.history = []
        self.recent = deque(maxlen=128)
        self.pending = deque()
        self.subtitles = {}
        self.stream_media = {}
        self.frames = []
        self.tasks = set()
        if profile == V1:
            self.wearing = self.on_demand_capture = True
            self.v1_faults = {}
            self.walk = WalkMeterSim()
            self._reset_motion()
            self.stray_hall = False
            self.budget.used["auto_stops"] = 0
            self.last_exposure_ms = -math.inf
            self.capture_frame = self.frame_finished = None
            self.user_camera_until_ms = 0
            self.camera_priority = self.camera_task = self.frame_request = self.frame_deadline = None
            self.frame_ids = deque(maxlen=128)
            self.frame_requests = {}
            self.frame_downlinks = []
            self.frame_network = "real_oss"

    def _reset_motion(self):
        self.last_motion = self.still_yaw = self.sent_walk_epoch = None
        self.sent_path_seq = 0

    async def send(self, kind, payload, *, mid=None):
        ws = self.ws
        if ws is None or not self.sid:
            return False
        if self.profile == V1 and "captureElapsedMs" in payload:
            payload = dict(payload, sampleElapsedMs=self.budget.ms())
        motion = self.profile == V1 and payload.get("event") == "motion"
        if motion and self.sent_walk_epoch == payload["walkEpoch"] and "pathDelta" in payload:
            # A preceding queued frame may have succeeded since this sample was taken.
            points = [p for p in payload["pathDelta"] if p["seq"] > self.sent_path_seq]
            payload = payload.copy()
            if points:
                payload["pathDelta"] = points
            else:
                del payload["pathDelta"]
        frame = dict(
            protocolVersion="2.0",
            type=kind,
            messageId=mid or str(uuid4()),
            orderSn=self.order,
            deviceSn=self.device,
            sessionId=self.sid,
            apkVersion=self.apk,
            timestamp=datetime.now(timezone.utc).isoformat(),
            payload=payload,
        )
        if self._token:
            frame["accessToken"] = self._token
        measure = self.profile == V1 and payload.get("event") in ("photo_capture", "photo_capture_result")
        timing = self.frame_requests.get(payload.get("requestId")) if measure else None
        sent = self.budget.ms() if timing else None
        try:
            await ws.send(json.dumps(frame, ensure_ascii=False, allow_nan=False))
        except ConnectionClosed:
            return False
        finally:
            if timing:
                timing["ws_send_ms"] = self.budget.ms() - sent
        # Studio can report enqueue success before the socket write. Commit here only.
        if (motion and ws is self.ws and self.wearing and not self.stopped
                and payload["walkEpoch"] == self.walk.epoch):
            if self.sent_walk_epoch != payload["walkEpoch"]:
                self.sent_walk_epoch, self.sent_path_seq = payload["walkEpoch"], 0
            if payload.get("pathDelta"):
                self.sent_path_seq = max(self.sent_path_seq, payload["pathDelta"][-1]["seq"])
        append_json(self.wire, dict(ms=self.budget.ms(), direction="up", frame=frame))
        return True

    def sample_ms(self):
        if self.profile == V1:
            # Distinct messages may share a millisecond. Sequence numbers
            # order them without pushing the shutter clock into the future.
            return self.budget.ms()
        self.last_sample_ms = max(self.last_sample_ms + 1, self.budget.ms())
        return self.last_sample_ms

    async def scan(self, beacons):
        now = time.monotonic()
        waiting = self.request is not None and now < self.request_deadline
        if not self.opened.is_set() or (self.profile == LIVE and (self.busy or waiting or self.owner)):
            return False
        cleaned = []
        for b in beacons:
            sn = b["bluetoothSn"]
            if (
                not isinstance(sn, str)
                or not sn.strip()
                or any(type(b[k]) is not int for k in ("major", "minor"))
            ):
                raise ValueError("invalid beacon")
            item = dict(bluetoothSn=sn, major=b["major"], minor=b["minor"])
            if "distance" in b:
                if not math.isfinite(b["distance"]) or b["distance"] < 0:
                    raise ValueError("invalid distance")
                item["distance"] = b["distance"]
            cleaned.append(item)
        if self.profile == V1:
            cleaned.sort(key=lambda b: b.get("distance", math.inf))
            if self.stray_hall:
                # Use a dedicated synthetic SN. 590 belongs to the dense pit1 layout.
                cleaned = [dict(bluetoothSn="6590", major=1, minor=6590, distance=0.5)]
            elif cleaned and self.v1_faults.get("unbound_first"):
                nearest = cleaned[0].get("distance", 1)
                cleaned.insert(0, dict(bluetoothSn="65535", major=1, minor=65535, distance=nearest / 2))
        signature = tuple((b["bluetoothSn"], b["major"], b["minor"]) for b in cleaned)
        data = dict(event="ble", source="glasses", beacon=cleaned)
        if self.profile == LIVE:
            if signature == self.signature and now - self.last_scan < 30:
                return False
        else:
            if self.profile != V1 and now - self.last_scan < 2:
                return False
            self.scan_seq += 1
            data.update(bootId=self.boot, scanSeq=self.scan_seq, sampleElapsedMs=self.sample_ms())
        if self.profile == V1:
            self.last_ble_sample = data
        if await self.send("environment.event", data):
            if self.profile == V1:
                self.stray_hall = False
            self.signature, self.last_scan = signature, now
            return True
        return False

    async def gps(self, longitude, latitude, *, located_at=None, accuracy_m=12, stale=False,
                  coordinate_system="WGS84", status="available", usable=True):
        if self.profile != V1 or not self.opened.is_set():
            return False
        if located_at is None:
            located_at = time.time_ns() // 1_000_000 - (1_200_000 if stale else 0)
        geo = dict(longitude=longitude, latitude=latitude, accuracyM=accuracy_m, locatedAt=located_at,
                   coordinateSystem=coordinate_system, status=status, usable=usable)
        return await self.send("environment.event", dict(event="gps", source="glasses", geo=geo))

    async def motion(self, state, *, suspected_slow_moving=None, movement_evidence=None):
        if self.profile not in (FULL, V1) or not self.opened.is_set():
            return False
        if state not in MOTIONS:
            raise ValueError("invalid motion")
        flags = {"suspectedSlowMoving": suspected_slow_moving, "movementEvidence": movement_evidence}
        sample = {}
        if self.profile == V1:
            at = self.walk.at_ms
            if not self.wearing or at is None:
                return False
            sample = self.walk.snapshot()
            yaw_trigger = False
            if not self.head_yaw_enabled:
                sample.pop("headYawDeg")
            elif state != "STOPPED":
                self.still_yaw = None
            else:
                yaw = sample["headYawDeg"]
                old = self.last_motion[2] if self.last_motion else {}
                if (not self.still_yaw or sample["walkEpoch"] != old.get("walkEpoch")
                        or abs((yaw - self.still_yaw[0] + 180) % 360 - 180) > 2):
                    self.still_yaw = (yaw, at)
                delta = abs((yaw - old.get("headYawDeg", yaw) + 180) % 360 - 180)
                yaw_trigger = delta > 45 or (delta >= 15 and at - self.still_yaw[1] >= 300)
            if self.last_motion:
                previous, sent_at, old, old_flags = self.last_motion
                if sample["walkEpoch"] == old["walkEpoch"] and (
                    at <= sent_at or (
                        state == previous and at - sent_at < 5000 and sample["turnSeq"] == old["turnSeq"]
                        and flags == old_flags
                        and not yaw_trigger
                    )
                ):
                    return False
            after = self.sent_path_seq if self.sent_walk_epoch == sample["walkEpoch"] else 0
            if points := self.walk.path_delta(after):
                sample["pathDelta"] = points
        self.motion_seq += 1
        sent = await self.send(
            "environment.event",
            dict(
                event="motion",
                trustedState=state,
                bootId=self.boot,
                motionSeq=self.motion_seq,
                **{k: v for k, v in flags.items() if isinstance(v, bool)},
                **{k: v for k, v in sample.items() if v is not None},
                sampleElapsedMs=at if self.profile == V1 else self.sample_ms(),
            ),
        )
        if sent and self.profile == V1 and self.wearing and sample["walkEpoch"] == self.walk.epoch:
            self.last_motion = state, at, sample, flags
        return sent

    async def sensors(self, sample):
        """Sample the current pose every two seconds, never catch up with fabricated windows."""
        while not self.stopped and not self.budget.stop.is_set():
            await self.opened.wait()
            beacons, state = sample()
            await self.scan(beacons)
            await self.motion(state)
            await asyncio.sleep(2)

    def exposure_ms(self, render_age_ms):
        """Rebase the browser's monotonic interval before starting OSS upload."""
        if (type(render_age_ms) not in (int, float) or not math.isfinite(render_age_ms)
                or render_age_ms < 0):
            raise ValueError("invalid render age")
        at = self.budget.ms() - round(render_age_ms)
        if at < 0:
            raise ValueError("exposure before device boot")
        self.last_exposure_ms = max(self.last_exposure_ms, at)
        return at

    def photo_payload(self, image_url, capture_elapsed_ms, capture_id=None):
        data = dict(imageUrl=image_url) if image_url or self.profile != V1 else {}
        if self.profile == V1:
            if (type(capture_elapsed_ms) is not int or not 0 <= capture_elapsed_ms <= self.budget.ms()
                    or not isinstance(capture_id, str) or not capture_id.strip()):
                raise ValueError("missing or invalid shutter anchor")
            data.update(captureId=capture_id, bootId=self.boot,
                        captureElapsedMs=capture_elapsed_ms, sampleElapsedMs=self.sample_ms())
        elif self.profile == FULL and capture_elapsed_ms is not None:
            self.last_sample_ms = max(self.last_sample_ms, capture_elapsed_ms)
            data.update(bootId=self.boot, captureElapsedMs=capture_elapsed_ms, sampleElapsedMs=self.sample_ms())
        return data

    async def photo(self, image_url, *, capture_elapsed_ms=None, capture_id=None, origin="ambient", request_id=None):
        data = self.photo_payload(image_url, capture_elapsed_ms, capture_id)
        if self.profile == V1:
            if not self.wearing or not image_url:
                return False
            data["origin"] = origin
            if request_id:
                data["requestId"] = request_id
        return await self.send("environment.event", dict(event="photo_capture", **data))

    @staticmethod
    def _identity(entry_id, identity_basis):
        if (not isinstance(entry_id, str) or not entry_id.strip()
                or identity_basis not in ("independent", "area_assisted")):
            raise ValueError("platform entry ID and origin required")
        return dict(entryId=entry_id.strip(), identityBasis=identity_basis)

    @property
    def has_active_speech(self):
        return self.owner is not None

    @property
    def speech_phase(self):
        return "playing" if self.is_playing else "starting" if self.has_active_speech else "idle"

    @property
    def is_playing(self):
        return self.owner is not None and self.owner.get("playing_at_ms") is not None

    async def auto_stop(self, image_url, *, capture_elapsed_ms, capture_id, during_playback=False,
                        entry_id=None, identity_basis=None):
        # No interrupt or foreground slot, including when explicitly probing
        # concurrent stop delivery while the user is listening.
        if (self.profile != V1 or not self.wearing or not self.opened.is_set()
                or (self.has_active_speech and not during_playback)):
            return None
        data = self.photo_payload(image_url, capture_elapsed_ms, capture_id)
        if entry_id is not None:
            data.update(self._identity(entry_id, identity_basis))
        elif not image_url:
            raise ValueError("missing recognition evidence")
        rid = uuid4().hex
        data.update(scene="stop", text="", origin="local_auto" if entry_id else "motion", requestId=rid)
        if await self.send("user.event", data):
            self.budget.used["auto_stops"] += 1
            return rid
        return None

    async def empty_stop(self):
        if self.profile != V1 or not self.opened.is_set():
            return False
        sent = await self.send("user.event", dict(scene="stop", text="", origin="user"))
        if sent:
            self.request = None
            self.stream_media.clear()
        return sent

    async def ask(self, text, image_url=None, *, capture_elapsed_ms=None, capture_id=None, historical=False,
                  capture_mode="normal", entry_id=None, identity_basis=None):
        if not self.opened.is_set():
            raise ConnectionError("offline")
        link = self.ws
        data = dict(text=text, requestId=uuid4().hex)
        if self.profile == V1:
            data["origin"] = "user"
            if image_url or entry_id is not None:
                if not self.wearing:
                    raise ConnectionError("not worn")
                if historical:
                    if not image_url or entry_id is not None or capture_id is not None or capture_elapsed_ms is not None:
                        raise ValueError("historical image cannot carry live evidence")
                    data.update(imageUrl=image_url, scene="intention", captureMode="normal")
                else:
                    data.update(self.photo_payload(image_url, capture_elapsed_ms, capture_id),
                                scene="intention", captureMode=capture_mode)
                if entry_id is not None:
                    data.update(self._identity(entry_id, identity_basis))
            await self.preempt_by_user()
        self.budget.charge("user_turns")
        await self.interrupt("replaced")
        if (image_url or entry_id is not None) and self.ws is not link:
            raise ConnectionError("stale photo")
        if self.profile == V1 and "captureId" in data:
            data["sampleElapsedMs"] = self.sample_ms()
        if image_url and self.profile != V1:
            data.update(self.photo_payload(image_url, capture_elapsed_ms), scene="intention", captureMode="normal")
        self.request = data["requestId"]
        self.request_deadline = time.monotonic() + 60
        try:
            if not await self.send("user.event", data):
                raise ConnectionError("user.event undelivered")
        except BaseException:
            if self.request == data["requestId"]:
                self.request = None
            raise
        return data["requestId"]

    async def set_wearing(self, wearing):
        if self.wearing == wearing:
            return
        self.wearing = wearing
        self._reset_motion()
        if wearing:
            self.walk.interrupt()
        else:
            self.user_camera_until_ms = 0
            await self.cancel_camera("not_worn", "not_worn")
        await self.report_state()

    async def set_on_demand_capture(self, enabled):
        self.on_demand_capture = enabled
        if not enabled and self.camera_priority == "requested":
            await self.cancel_camera("unsupported", "feature_disabled")
        await self.report_state()

    async def _frame_result(self, rid, status, reason):
        row = self.frame_requests[rid]
        row.update(terminal_status=status, reason=reason, cancel_reason=reason, terminal_ms=self.budget.ms())
        return await self.send("environment.event", dict(
            event="photo_capture_result", requestId=rid, status=status, reason=reason,
            bootId=self.boot, sampleElapsedMs=self.sample_ms(),
        ))

    def _release_camera(self):
        self.camera_priority = self.camera_task = self.frame_request = self.frame_deadline = None

    async def cancel_camera(self, status=None, reason=None):
        # Revoke before awaiting so an old callback can never release a new
        # owner's camera. This also covers cancellation before the first tick.
        task, rid = self.camera_task, self.frame_request
        self._release_camera()
        if task and task is not asyncio.current_task():
            task.cancel()
        if rid and not status:
            self.frame_requests[rid].update(terminal_status="cancelled", reason="disconnected", cancel_reason="disconnected",
                                            terminal_ms=self.budget.ms())
        if rid and status:
            await self._frame_result(rid, status, reason)

    async def preempt_by_user(self):
        if self.camera_priority not in (None, "user") and self.camera_task is not asyncio.current_task():
            await self.cancel_camera("busy", "preempted_by_user")

    @asynccontextmanager
    async def camera(self, priority):
        """One camera across shutter, encoding and upload. Never queue a shot."""
        if self.camera_priority and CAMERA_PRIORITY[priority] > CAMERA_PRIORITY[self.camera_priority]:
            await self.cancel_camera("busy", "preempted_by_" + priority)
        if not self.wearing or self.camera_priority:
            yield False
            return
        self.camera_priority, self.camera_task = priority, asyncio.current_task()
        try:
            yield True
        finally:
            if self.camera_task is asyncio.current_task():
                self._release_camera()

    async def _get_frame(self, data, at=None):
        rid, ttl = data.get("requestId"), data.get("ttlMs")
        if at is None:
            at = self.budget.ms()
        valid = type(ttl) is int and ttl > 0
        row = dict(
            requestId=rid, downlink_ms=at, ttl_ms=ttl if type(ttl) is int else None,
            deadline_s=(at + ttl) / 1000 if valid else None, cold_start_ms=0, capture_wait_ms=None,
            encode_ms=None, sim_network_delay_ms=0, sts_ms=None, sts_cache_hit=None, oss_attempts=0,
            oss_post_ms=None, file_url_ms=None, verify_ms=None, total_ms=None, ws_send_ms=None,
            server_received_ms="缺证", pooled_ms="缺证", model_used_ms="缺证",
            last_completed_stage="downlink", failed_stage=None, terminal_status="pending",
            cancel_reason=None, network_mode=self.frame_network)
        self.frame_downlinks.append(row)
        if not isinstance(rid, str) or not rid.strip():
            row.update(requestId=None, terminal_status="invalid_request", terminal_ms=at)
            return
        if rid in self.frame_ids:
            row.update(terminal_status="duplicate", terminal_ms=at)
            return
        self.frame_ids.append(rid)
        self.frame_requests[rid] = row
        if not self.wearing:
            return await self._frame_result(rid, "not_worn", "not_worn")
        if not self.on_demand_capture or not self.capture_frame:
            return await self._frame_result(rid, "unsupported", "camera_unavailable")
        if type(ttl) is not int or ttl <= 0:
            return await self._frame_result(rid, "expired", "invalid_ttl")
        if self.camera_priority or self.budget.ms() < self.user_camera_until_ms or self.v1_faults.get("camera_busy"):
            return await self._frame_result(rid, "busy", "foreground_camera_active")
        if self.v1_faults.get("silent_drop"):
            row.update(terminal_status="silent_drop", cancel_reason="silent_drop", terminal_ms=at)
            return
        deadline = asyncio.get_running_loop().time() + (ttl - max(0, self.budget.ms() - at)) / 1000
        self.camera_priority, self.frame_request, self.frame_deadline = "requested", rid, deadline
        self.camera_task = asyncio.create_task(self._capture_requested(rid, deadline, self.ws))
        self.tasks.add(self.camera_task)
        self.camera_task.add_done_callback(self.tasks.discard)

    async def _capture_requested(self, rid, deadline, link):
        cid = uuid4().hex
        delivered = False
        row = self.frame_requests[rid]
        row["capture_id"] = cid
        try:
            async with asyncio.timeout_at(deadline) as timer:
                if delay := self.v1_faults.get("cold_start_ms"):
                    start = self.budget.ms()
                    try:
                        await asyncio.sleep(delay / 1000)
                        row["last_completed_stage"] = "cold_start"
                    except asyncio.CancelledError:
                        row["failed_stage"] = "cold_start"
                        raise
                    finally:
                        row["cold_start_ms"] = self.budget.ms() - start
                shot = await self.capture_frame(cid)
                if self.camera_task is not asyncio.current_task() or link is not self.ws:
                    return
                if timer.expired() or asyncio.get_running_loop().time() >= deadline:
                    raise TimeoutError
            # TTL ends at handoff to the network. Uplink transit still counts
            # against the independent server deadline.
            self._release_camera()
            sent = self.budget.ms()
            try:
                delivered = await self.photo(**shot, capture_id=cid, origin="requested", request_id=rid)
            finally:
                row.update(uplink_ms=self.budget.ms() - sent, terminal_ms=self.budget.ms())
                row["within_device_window"] = row["terminal_ms"] <= row["downlink_ms"] + row["ttl_ms"]
            if delivered:
                row.update(last_completed_stage="ws_send", terminal_status="delivered")
            else:
                row.update(terminal_status="failed", failed_stage="ws_send", cancel_reason="send_failed")
        except TimeoutError:
            if self.camera_task is asyncio.current_task():
                await self._frame_result(rid, "expired", "ttl_exceeded")
        except Exception as exc:
            if self.camera_task is asyncio.current_task():
                await self._frame_result(rid, "failed", type(exc).__name__)
        finally:
            if self.camera_task is asyncio.current_task():
                self._release_camera()
            if row["terminal_status"] in ("busy", "not_worn", "unsupported", "cancelled") and row.get("reason"):
                row["cancel_reason"] = row["reason"]
            if row["terminal_status"] == "pending":
                row.update(terminal_status="cancelled", cancel_reason="connection_or_task_closed",
                           terminal_ms=self.budget.ms())
            if self.frame_finished:
                await self.frame_finished(cid, delivered)

    async def report_state(self):
        speaking = self.is_playing if self.profile == V1 else bool(self.owner)
        data = dict(phase="PLAYING" if speaking else "IDLE")
        if self.profile == FULL:
            data.update(capabilities=CAPABILITIES, bootId=self.boot)
        elif self.profile == V1:
            if self.real_glasses_phase_only:
                data.update(bootId=self.boot, wearing=self.wearing)
            else:
                data.update(capabilities=CAPABILITIES_V1 if self.on_demand_capture else CAPABILITIES_V1[:-1],
                            bootId=self.boot, wearing=self.wearing)
        await self.send("state.report", data)

    async def receive(self, frame):
        at = self.budget.ms()
        append_json(self.wire, dict(ms=at, direction="down", frame=frame))
        kind, data = frame["type"], frame.get("payload") or {}
        mid = frame.get("messageId")
        valid = isinstance(mid, str) and bool(mid.strip())
        if kind == "session.open":
            self.stream_media.clear()
            self.sid = frame["sessionId"]
            self.request = None
            self.signature = None
            self.last_scan = -math.inf
            if self.profile == V1:
                self.frame_ids.clear()
                self._reset_motion()
            if self.profile in (FULL, V1):
                await self.report_state()
        ack = None
        if valid and frame.get("ackRequired") is True and kind not in ("llm.stream.delta", "llm.stream.media"):
            if await self.send("message.ack", dict(messageId=mid)):
                ack = self.budget.ms()
        # Retain the envelope ID locally to correlate playback without guessing by timestamp.
        observed = dict(data, messageId=mid) if kind == "presentation.command" else data
        self.frames.append((at, kind, redact(observed)))
        stream = (data.get("taskId"), data.get("requestId"))
        if kind in ("llm.stream.start", "task.cancelled", "task.failed", "task.completed", "task.expired", "error"):
            self.stream_media.pop(stream, None)
        if kind == "llm.stream.media":
            # Compare the original objects before URL query strings are redacted.
            if any(stream) and isinstance(data.get("media"), dict):
                self.stream_media[stream] = (mid, data["media"])
            return
        if data.get("requestId") == self.request and kind in (
            "presentation.command",
            "task.completed",
            "task.cancelled",
            "task.failed",
            "task.expired",
            "error",
        ):
            self.request = None
        if kind == "session.open":
            while self.pending:
                report, rid = self.pending[0]
                if not await self.send("presentation.command.reply", report, mid=rid):
                    return
                self.pending.popleft()
            self.disconnect_reason = None
            self.opened.set()
        elif kind == "session.ping":
            await self.send("session.pong", {})
        elif kind == "get.state":
            await self.report_state()
        elif kind == "device.get_frame" and self.profile == V1:
            await self._get_frame(data, at)
        elif kind in ("llm.stream.start", "llm.stream.delta"):
            key = data.get("requestId") or data.get("taskId", "")
            self.subtitles[key] = (
                "" if kind.endswith(".start") else self.subtitles.get(key, "") + data.get("delta", "")
            )
        elif kind == "presentation.command" and valid:
            for previous in self.recent:
                if previous["messageId"] == mid:
                    if previous.get("reply"):
                        await self.send("presentation.command.reply", previous["reply"])
                    return
            await self.interrupt("replaced")
            self.epoch += 1
            text = data.get("text") or ""
            meta = data.get("responseMeta") or {}
            source = (data.get("speechSource") or data.get("speech_source")
                      or meta.get("speechSource") or meta.get("speech_source"))
            inferred_expert = meta.get("expert") or ("tour" if source in ("proactive", "ble") else None)
            record = dict(
                messageId=mid,
                playEpoch=self.epoch,
                received_at_ms=at,
                requestId=data.get("requestId"),
                expert=inferred_expert,
                ack_at_ms=ack,
                synth_first_byte_ms=None,
                playing_at_ms=None,
                ended_at_ms=None,
                actual_audio_s=0,
                server_guard_s=max(60, len(text) / 3 + 5),
                guard_exceeded=False,
            )
            if source in ("control", "qa", "proactive", "ble"):
                record["speech_source"] = source
            media = meta.get("media")
            streamed = self.stream_media.pop(stream, None)
            if streamed:
                record.update(stream_media_id=streamed[0], media_match=streamed[1] == media)
            elif media:
                record["media_match"] = None
            self.history.append(record)
            self.recent.append(record)
            self.owner = record
            if not text.strip():
                await self.finish(record, "rejected", "notReady")
                return
            self.play_task = asyncio.create_task(self.play(text, record))
            self.tasks.add(self.play_task)
            self.play_task.add_done_callback(self.tasks.discard)

    async def play(self, text, record):
        loop = asyncio.get_running_loop()
        deadline = loop.time() + self.START_S - (self.budget.ms() - record["received_at_ms"]) / 1000
        try:
            async with asyncio.timeout_at(deadline) as timer:

                async def progress(seconds):
                    if (
                        self.owner is not record
                        or not math.isfinite(seconds)
                        or seconds <= record["actual_audio_s"]
                    ):
                        return
                    record["actual_audio_s"] = seconds
                    record["guard_exceeded"] = seconds > record["server_guard_s"]
                    timer.reschedule(loop.time() + self.STALL_S)
                    if record["playing_at_ms"] is None:
                        record["playing_at_ms"] = self.budget.ms()
                        await self.send(
                            "presentation.command.reply", dict(messageId=record["messageId"], phase="started")
                        )

                audio = asyncio.create_task(self.sink.play(text, record, progress))
                self.tasks.add(audio)
                audio.add_done_callback(self.tasks.discard)
                try:
                    await asyncio.shield(audio)
                finally:
                    if not audio.done():
                        audio.cancel()
                if self.owner is not record:
                    return
                if record["playing_at_ms"] is None:
                    raise ValueError("no decoded audio")
        except asyncio.CancelledError:
            # Explicit interrupts already relinquished this record. A sink that
            # aborts on its own still owes the Agent a terminal receipt.
            await self.finish(record, "failed", "error")
            raise
        except Exception as exc:
            record["error"] = type(exc).__name__
            await self.finish(record, "failed", "error")
        else:
            await self.finish(record, "finished")

    async def finish(self, record, phase, cause=None):
        if self.owner is not record:
            return
        self.owner = None
        report = dict(messageId=record["messageId"], phase=phase)
        if cause:
            report["cause"] = cause
        record.update(ended_at_ms=self.budget.ms(), reply=report)
        rid = str(uuid4())
        if not await self.send("presentation.command.reply", report, mid=rid):
            self.pending.append((report, rid))

    async def interrupt(self, cause="stop"):
        if cause not in ("replaced", "stop"):
            raise ValueError("invalid interruption")
        if self.owner:
            self.play_task.cancel()
            await self.finish(self.owner, "interrupted", cause)

    async def change_identity(self, order, device, token=""):
        if (order, device) != (self.order, self.device):
            if self.ws is not None:
                raise RuntimeError("disconnect before identity change")
            await self.interrupt()
            self.pending.clear()
            self.recent.clear()
            self.subtitles.clear()
            self.stream_media.clear()
            self.signature = None
            self.request = None
            self.last_scan = -math.inf
            self.busy = False
            self.frames.clear()
            self.history.clear()
            if hasattr(self.sink, "change_identity"):
                self.sink.change_identity(order, token)
            self.order, self.device = order, device
        self._token = token

    async def run(self):
        if self.budget.max_wall_s is None:
            return await self._connections()
        try:
            async with asyncio.timeout_at(
                asyncio.get_running_loop().time() + self.budget.max_wall_s - self.budget.ms() / 1000
            ):
                await self._connections()
        except TimeoutError:
            self.budget.reason = "wall_s"
            self.budget.stop.set()
            await self.close()
            raise LimitReached("wall_s") from None

    async def _connections(self):
        initial_failures = 0
        while not self.stopped and not self.budget.stop.is_set():
            sep = "&" if "?" in self.url else "?"
            url = self.url + sep + urlencode(dict(orderSn=self.order, deviceSn=self.device))
            ws = None
            try:
                headers = {"Authorization": "Bearer " + self._token} if self._token else None
                async with DirectConnect(
                    url, additional_headers=headers, proxy=None, open_timeout=6, close_timeout=1
                ) as ws:
                    initial_failures = 0
                    self.ws = ws
                    async for raw in ws:
                        await self.receive(json.loads(raw))
                    self.disconnect_reason = "远端关闭"
            except InvalidStatus as exc:
                self.disconnect_reason = "握手失败"
                append_json(self.wire, dict(ms=self.budget.ms(), http_status=exc.response.status_code))
                if exc.response.status_code < 500:
                    raise HandshakeRejected(exc.response.status_code) from None
            except (ConnectionClosed, OSError, TimeoutError) as exc:
                self.disconnect_reason = ("超时" if isinstance(exc, TimeoutError) else
                                          "远端关闭" if isinstance(exc, ConnectionClosed) else "网络异常")
                append_json(self.wire, dict(ms=self.budget.ms(), error=type(exc).__name__))
                if self.epoch == 0 and isinstance(exc, (OSError, TimeoutError)):
                    initial_failures += 1
                    if initial_failures >= 3:
                        raise ConnectionError(f"Agent WebSocket unreachable ({self.url})") from None
                    await asyncio.sleep(0.35)
            finally:
                self.opened.clear()
                self.ws = None
                self.sid = ""
                if self.profile == V1 and ws is not None:
                    self._reset_motion()
                    # A socket reset alone does not invalidate a continuously sampled meter.
                    # WalkMeterSim starts a new epoch on an actual sensor gap.
                    self.user_camera_until_ms = 0
                    await self.cancel_camera()
            if ws is not None:
                append_json(
                    self.wire,
                    dict(
                        ms=self.budget.ms(),
                        close_code=ws.close_code,
                        replaced=ws.close_reason == "replaced by reconnect",
                    ),
                )
                if (
                    ws.close_code == 1000 and ws.close_reason == "replaced by reconnect"
                ) or ws.close_code == 4410:
                    self.stopped = True
                    await self.interrupt()
                    return
            await asyncio.sleep(1)

    async def close(self):
        self.stopped = True
        if self.profile == V1:
            self._reset_motion()
            await self.cancel_camera()
        await self.interrupt()
        if self.ws:
            await self.ws.close()
        await asyncio.gather(*self.tasks, return_exceptions=True)
