"""Studio V1 bridge. Device events use the same WS as the pinned tracks."""
import asyncio
from collections import Counter
import math
import time
from uuid import uuid4

from ..agent_launcher import BEAT_ID, CHECKPOINTS, decision_fields, observation_fields
from ..oss_uploader import stage
from ..scenario import TwinOptions
from ..schemas import CameraFaults


def looking_at_pit(p, rect):
    """Intersection of the 45 degree camera frustum with the pit on the floor plan."""
    x, y = p["x_m"], p["y_m"]
    left, top, right, bottom = rect
    if not (8 < x <= 253 and 0 <= y <= 72 and -70 <= p["pitch_deg"] <= 22.5):
        return False
    for angle in (p["yaw_deg"], p["yaw_deg"] - 22.5, p["yaw_deg"] + 22.5):
        dx, dy = math.cos(math.radians(angle)), math.sin(math.radians(angle))
        near, far = 0, math.inf
        for origin, direction, low, high in ((x, dx, left, right), (y, dy, top, bottom)):
            if abs(direction) < 1e-8:
                if not low <= origin <= high:
                    far = -1
                continue
            a, b = sorted(((low - origin) / direction, (high - origin) / direction))
            near, far = max(near, a), min(far, b)
        if far > near:
            return True
    return False


def v1_decision(result):
    fields = decision_fields(result)
    if fields:
        if type(result.get("had_photo")) is bool:
            fields["had_photo"] = result["had_photo"]
        if type(result.get("llm_ms")) is int:
            fields["llm_ms"] = result["llm_ms"]
    return fields


class DigitalTwin:
    controls = {"stray_hall_beacon", "wear_toggle", "camera_fault", "camera_user", "gps_stale_replay",
                "on_demand_capture", "motion_auto_recog", "stop_while_speaking"}

    def __init__(self, session, config):
        self.s = session
        self.options = TwinOptions.model_validate({k: config[k] for k in TwinOptions.model_fields if k in config})
        if not session.meta.get("case_sha256"):
            session.meta["config"].update(self.options.model_dump())
        session.meta.update(twin_events=[], activation_delay_s=None)
        self.frames, self.waiters = {}, {}
        self.job = self.arrival = self.task_id = self.last_decision = self.review = None
        self.last_stop = self.last_ambient = -math.inf
        self.last_started = None
        self.last_link = self.state = self.spent_standby = self.active_standby = None
        self.next_scan = self.stray_key = None
        self.reset_stop()

    def attach(self, d):
        d.head_yaw_enabled = self.options.head_yaw_enabled
        self.s.meta.update(head_yaw_enabled=d.head_yaw_enabled, walk_meter_enabled=d.walk is not None,
                           walk_protocol_version="walkV1+pathDelta" if d.walk is not None else None)
        d.on_demand_capture = self.options.on_demand_capture
        d.v1_faults = self.options.v1_faults.model_dump()
        d.capture_frame = self.capture
        d.frame_finished = self.finish

    def summarize_frames(self):
        s = self.s
        requests = s.device.frame_downlinks
        tasks = [r for r in s.capture_results if r["trigger"] == "requested"]
        delivered = sum(r["status"] == "delivered" for r in tasks)
        s.meta.update(frame_protocol=dict(total=len(requests),
                           terminal_status=dict(Counter(r["terminal_status"] for r in requests)),
                           network_modes=dict(Counter(r["network_mode"] for r in requests))),
                      frame_tasks=dict(total=len(tasks), delivered=delivered,
                                       delivery_rate=delivered / len(tasks) if tasks else None))

    def reconcile_stray_lookups(self):
        # A device receipt proves transmission only. A successful pit2 lookup proves resolution.
        s = self.s
        events = [r for r in [*s.meta.get("event_ledger", []), *s.injected_actions]
                  if r["kind"] == "stray_hall_beacon" and r["status"] == "executed"]
        if not events:
            return
        # The proxy has no per-event ID. Never assign a partial count to an arbitrary event.
        if s.meta.get("stray_hall_lookup_count", 0) < len(events):
            for row in events:
                row.update(status="failed", reason="异厅信标已发送，缺少可核对的二号坑查位回执")

    def summarize_start(self):
        s = self.s
        # Only Agent observations attest confidence and admission. In particular
        # an indoor beacon, welcome or first spoken command cannot prove either.
        credible = next((r["at_s"] for r in s.perception_events if r.get("inside_state") == "inside"
                         and r.get("hall_level") == "high"), None)
        activation = next((r["at_s"] for r in s.decisions if r.get("stage") == "activation"
                           and r.get("automatic") is True and r.get("task_id")
                           and type(r.get("at_s")) in (int, float)), None)
        first_audio = min(((r["playing_at_ms"] - s.offset) / 1000 for r in s.device.history
                           if r.get("expert") == "tour" and r.get("playing_at_ms") is not None), default=None)
        arrival = s.walk.arrival_at_s if s.walk.automatic and s.meta["config"].get("approach_from_east") else 0
        observed = next((r["commission_s"] for r in s.decisions if r.get("stage") == "state"
                         and r.get("commission_s")), None)
        scripted, default = s.meta.get("script_commission_s"), s.meta.get("method_default_s")
        source = ("script" if scripted and observed == scripted else "method_default" if not scripted
                  and default and observed == default else "observed" if observed else "缺证")
        s.meta.update(commission_s=observed, commission_source=source, arrival_at_s=arrival, perception_credible_at_s=credible,
                      auto_activated_at_s=activation, first_audio_at_s=first_audio,
                      start_mode="commandless" if self.options.commandless_start else "explicit_command")

    def reset_stop(self):
        self.still_since = self.stop_yaw = None
        self.recognized = self.ambient = False

    def at_s(self):
        return max(0, self.s.budget.ms() - self.s.offset) / 1000

    async def event(self, event, **details):
        row = dict(event=event, at_s=self.at_s(), **details)
        self.s.meta["twin_events"].append(row)
        await self.s.emit("twin", **row)

    def scan_due(self, clock, attach):
        if attach or self.next_scan is None:
            self.next_scan = clock + 2
        elif clock < self.next_scan:
            return False
        else:
            # Keep phase after jitter and skip missed ticks instead of replaying.
            self.next_scan += 2 * (1 + (clock - self.next_scan) // 2)
        return True

    async def location(self, p, beacons, attach):
        d = self.s.device
        if self.stray_key is not None:
            key, self.stray_key = self.stray_key, None
            await self.s.emit("device", key=key, blocked=self.s.blocked)
            return
        if self.arrival is None and any(b["bluetoothSn"] != "585" for b in beacons):
            self.arrival = self.at_s()
            await self.event("arrival", status="ble", entry_mode=self.options.entry_mode)
        replay = attach and self.last_link is not None and self.last_link is not d.ws
        self.last_link = d.ws
        if replay and d.v1_faults.get("gps_stale_replay"):
            await d.gps(109.2750, 34.3845, stale=True)
        elif p["x_m"] >= 253 or p["x_m"] <= 8:
            # Synthetic doorway fixes with phone uncertainty, never a precise indoor position.
            await d.gps(109.2750 if p["x_m"] >= 253 else 109.2718, 34.3845)

    async def control(self, msg):
        s, d = self.s, self.s.device
        kind, key = msg["type"], msg.get("key")
        if kind == "camera_user":
            d.user_camera_until_ms = d.budget.ms() + 4000
            return await d.preempt_by_user()
        injected = s.meta.get("allow_live_inject") and isinstance(key, str) and key.startswith("inject:")
        if injected:
            row = next((a for a in reversed(s.injected_actions) if key in (a["key"], a["key"] + ":restore")), None)
            if not row or row["kind"] != kind or kind not in ("wear_toggle", "stray_hall_beacon", "gps_stale_replay"):
                raise ValueError("unregistered injection")
            if kind == "wear_toggle":
                params = row["params"]
                restore = not params["wearing"] and params.get("duration_s") and key.endswith(":restore")
                if msg.get("wearing") is not (True if restore else params["wearing"]):
                    raise ValueError("unexpected wear state")
        if s.meta.get("case_sha256") and not injected:
            event = s.walk.scripted_event(key)
            if not event or event["kind"] != kind or any(msg.get(k) != event[k] for k in ("wearing", "v1_faults") if k in event):
                raise ValueError("frozen twin event")
        if kind == "wear_toggle":
            if type(msg["wearing"]) is not bool:
                raise ValueError("wearing")
            return await s.handle(dict(type="unworn", value=not msg["wearing"], key=key, source=msg.get("source")))
        if kind == "stray_hall_beacon":
            if d.stray_hall:
                return await s.emit("warning", key=key, reason="上个异厅信标尚未发出")
            d.stray_hall, self.stray_key = True, key
            s.actions.append(dict(ms=s.budget.ms(), type=kind, key=key))
            return
        if kind == "gps_stale_replay":
            if not await d.gps(109.2750, 34.3845, stale=True):
                return await s.emit("warning", key=key, reason="未连接，旧定位未送出")
        elif kind == "camera_fault":
            d.v1_faults.update(CameraFaults.model_validate(msg["v1_faults"]).model_dump())
        else:
            if type(msg["value"]) is not bool:
                raise ValueError("switch")
            setattr(self.options, kind, msg["value"])
            if kind == "on_demand_capture":
                await d.set_on_demand_capture(msg["value"])
        s.actions.append(dict(ms=s.budget.ms(), type=kind, key=key, value=msg.get("value"),
                              v1_faults=d.v1_faults.copy()))
        await s.emit("device", key=key, blocked=s.blocked, v1_faults=d.v1_faults,
                     on_demand_capture=d.on_demand_capture, motion_auto_recog=self.options.motion_auto_recog,
                     stop_while_speaking=self.options.stop_while_speaking)

    async def sense(self, ms, p, stable, *, stopped_since=None):
        s, d = self.s, self.s.device
        if not s.photo_ready() or (not stable and stopped_since is None):
            self.reset_stop()
            return
        if not stable:
            return
        if self.still_since is None or abs((p["yaw_deg"] - self.stop_yaw + 180) % 360 - 180) > 45:
            self.still_since = (round(stopped_since * 1000) if self.still_since is None and stopped_since is not None
                                else ms)
            self.stop_yaw = p["yaw_deg"]
            self.recognized = self.ambient = False
        if self.job and not self.job.done():
            return
        held = ms - self.still_since
        foreground = (d.busy or d.request and time.monotonic() < d.request_deadline
                      or d.budget.ms() < d.user_camera_until_ms or s.job and not s.job.done())
        pit_rect = s.venue.get("scene_3d", {}).get("pit_rect")
        facing_target = looking_at_pit(p, pit_rect) if pit_rect else True
        if self.options.motion_auto_recog and not self.recognized and facing_target:
            # Give the 1 s stop edge priority over a low-frequency spare frame.
            if held < 1000 or ms - self.last_stop < 3000:
                return
            self.recognized = True
            if d.has_active_speech and not self.options.stop_while_speaking:
                return await self.event("stop", speaking=True, speech_phase=d.speech_phase, status="suppressed")
            if (foreground and not d.has_active_speech) or d.camera_priority in ("user", "precise"):
                return await self.event("stop", speaking=d.has_active_speech, speech_phase=d.speech_phase, status="busy")
            self.last_stop = ms
            self.job = asyncio.create_task(self.automatic("motion"))
        elif (s.auto_capture and not self.ambient and held >= 600 and not foreground and not d.camera_priority
              and ms - self.last_ambient >= 12000 and d.budget.ms() - d.last_exposure_ms >= 12000):
            self.ambient, self.last_ambient = True, ms
            self.job = asyncio.create_task(self.automatic("ambient"))

    def receive(self, msg):
        future = self.waiters.get((msg["capture_id"], msg["trigger"]))
        if future and not future.done():
            future.set_result(msg)

    async def capture(self, cid, trigger="requested"):
        s = self.s
        if not s.photo_ready():
            raise ConnectionError("camera unavailable")
        future = self.waiters[cid, trigger] = asyncio.get_running_loop().create_future()
        frame = self.frames[cid] = dict(capture_id=cid, trigger=trigger, t_s=int(self.at_s()),
                                        image_source="render_3d", capture_stable=bool(s.sensor and s.sensor["capture_stable"]),
                                        oss=None, scene_verdict=None, scene_verdicts=[])
        try:
            timing = {}
            if trigger == "requested":
                frame["requestId"] = s.device.frame_request
                timing = s.device.frame_requests[s.device.frame_request]
            with stage(timing, "capture_wait"):
                await s.emit("capture.request", capture_id=cid, trigger=trigger)
                async with asyncio.timeout(4):
                    msg = await future
            if not msg.get("jpeg") or not s.photo_ready():
                raise ValueError("camera unavailable")
            url, exposure = await s.upload_frame(msg, frame)
            return dict(image_url=url, capture_elapsed_ms=exposure)
        finally:
            self.waiters.pop((cid, trigger), None)

    async def finish(self, cid, delivered):
        if frame := self.frames.pop(cid, None):
            if delivered:
                self.s.latest_photo = frame
            await self.s.photo_status(frame, "delivered" if delivered else "failed",
                                      None if delivered else "未送达，详见相机回执")

    async def automatic(self, trigger):
        d = self.s.device
        cid, delivered, status = uuid4().hex, False, "cancelled"
        phase = d.speech_phase
        try:
            async with d.camera(trigger) as acquired:
                if not acquired:
                    status = "busy"
                    return
                shot = await self.capture(cid, trigger)
                if trigger == "motion":
                    phase = d.speech_phase
                    delivered = bool(await d.auto_stop(**shot, capture_id=cid,
                                                      during_playback=self.options.stop_while_speaking))
                elif self.s.auto_capture:
                    delivered = await d.photo(**shot, capture_id=cid, origin="ambient")
                status = "sent" if delivered else "suppressed"
        except Exception as exc:
            status = type(exc).__name__
        finally:
            await self.finish(cid, delivered)
            if trigger == "motion":
                await self.event("stop", status=status, speaking=phase != "idle", speech_phase=phase, capture_id=cid)

    async def observe(self, task_id, cp):
        s = self.s
        if self.task_id != task_id:
            self.task_id = task_id
            self.transition = None
            self.last_decision_at = None
            self.last_started = None
            self.last_decision = self.review = self.state = self.spent_standby = self.active_standby = None
            s.director_scope = (s.device.sid, task_id, s.director_generation())
            automatic = cp.get("automatic")
            delay = None if self.arrival is None else round(self.at_s() - self.arrival, 3)
            if automatic is True and s.meta["activation_delay_s"] is None:
                s.meta["activation_delay_s"] = delay
            await s.record_director("activation" if automatic is True else "tour_root",
                                    task_id=task_id, automatic=automatic, activation_delay_s=delay)
        if cp.get("method_version") not in ("v2.0", "v2.1"):
            duration = cp.get("duration_ms")
            commission = duration / 1000 if type(duration) in (float, int) and duration > 0 else None
            # A standby can be scheduled before the current segment finishes.
            standby, playing = cp.get("standby"), cp.get("playing_id")
            if standby != self.active_standby:
                self.active_standby, self.standby_origin_playing = standby, playing
                self.spent_standby = None
            if standby and (cp.get("block") or (playing and playing != self.standby_origin_playing)):
                self.spent_standby = standby
            hold = "hold" if cp.get("block") else None
            if not playing and standby and standby != self.spent_standby:
                hold = "standby"
            bookmark = cp.get("bookmark_until")
            now = time.time()
            if type(bookmark) in (float, int) and bookmark > now:
                hold = "bookmark"
            else:
                bookmark = None
            prior = cp.get("last_finished")
            target = (cp.get("queue") or [None])[0]
            if (target and s.meta.get("transitions", {}).get(prior) == target
                    and not (cp.get("playing_id") or cp.get("block") or bookmark or cp.get("interactive"))):
                if not self.transition or self.transition[0] != (prior, target):
                    self.transition = (prior, target), now
                since = cp.get("released_wall") or self.transition[1]
                if 0 <= now - since <= s.meta.get("transition_max_s", 60):
                    hold = "transition"
            else:
                self.transition = None
            state = dict(commission_s=commission, hold_kind=hold, paused=cp.get("paused") is True,
                         bookmark_until=bookmark, ended=False, closing_status=cp.get("closing_status"))
            state.update(observation_fields(cp))
            if isinstance(cp.get("adjustments"), list):
                state["adjustments_count"] = len(cp["adjustments"])
            if isinstance(cp.get("covered_core"), (list, set)):
                state["covered_core_count"] = len(cp["covered_core"])
            if "queue_ids" not in state and isinstance(cp.get("queue"), list):
                state.update(observation_fields({"queue_ids": cp["queue"]}))
            if state != self.state:
                self.state = state
                await s.record_director("state", **state,
                                        bookmark_remaining_s=round(bookmark - now, 1) if bookmark else None)
            # Director sets playing_id on the started receipt, not on reservation.
            mid, beat, variant = cp.get("playing_id"), cp.get("reserved"), cp.get("variant")
            if (isinstance(mid, str) and mid and isinstance(beat, str) and BEAT_ID.fullmatch(beat)
                    and isinstance(variant, str) and (mid, beat, variant) != self.last_started):
                self.last_started = mid, beat, variant
                await s.record_director("started", message_id=mid, reserved=beat, variant=variant,
                                        extended=beat in s.extended)
        review = tuple(tuple(q for q in CHECKPOINTS if q in (cp.get(k) or [])) for k in ("due", "reviewed"))
        if any(review) and review != self.review:
            self.review = review
            await s.record_director("checkpoint", due=review[0], reviewed=review[1])
        result = cp.get("v1_decision")
        last = cp.get("last_v1_decision")
        stamp = last.get("at_wall_s") if isinstance(last, dict) else None
        if not isinstance(result, dict) or not result.get("action"):
            result = last.get("decision") if isinstance(last, dict) and isinstance(last.get("decision"), dict) else last
        if isinstance(result, dict) and result.get("action") and (fields := v1_decision(result)):
            calls = result.get("logical", result.get("director_calls", cp.get("director_calls")))
            key = stamp, calls if stamp else result.get("key") or calls, fields
            # The previous snapshot survives while the next call is in flight.
            if key != self.last_decision and (stamp is None or stamp != self.last_decision_at):
                self.last_decision, self.last_decision_at = key, stamp
                await s.record_director("decision_v1", **fields, director_calls=calls)
