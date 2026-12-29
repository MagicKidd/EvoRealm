"""Studio-side ownership and evidence. No second simulator or Agent transport."""

from ..cases import digest as route_digest
import math
import re
import secrets
import time

from ..schemas import case_route

UNSUPPORTED = {"tts_failure", "tts_subtitle_fallback", "packet_drop", "terminal_drop", "cxr_ble_suspend"}
END_REASONS = {"observation_complete", "normal_closing", "closing_missed", "closing_timeout", "manual_stop", "webgl_lost", "watchdog_timeout",
               "start_failed", "auto_start_missed", "path_blocked", "ready_timeout", "session_terminated"}


class WalkOwnership:
    """Single Studio event loop. S19b reserves a batch and issues one ticket per item."""

    def __init__(self):
        self.batch_id = self.pending = None

    def reserve(self, batch_id):
        if not batch_id or self.batch_id is not None:
            raise ValueError("batch occupied")
        self.batch_id = batch_id

    def issue(self, batch_id, item_id, route_id, case=None, planned=None):
        if not self.batch_id or self.batch_id != batch_id or not item_id or self.pending:
            raise ValueError("batch ticket")
        ticket = secrets.token_urlsafe()
        self.pending = (ticket, item_id, route_id, case, planned)
        return ticket

    def release(self, batch_id):
        if self.batch_id != batch_id:
            raise ValueError("batch owner")
        self.batch_id = self.pending = None

    def revoke(self, batch_id, item_id):
        if self.batch_id == batch_id and self.pending and self.pending[1] == item_id:
            self.pending = None

    def claim(self, start):
        ticket = start.get("ticket")
        if ticket is None:
            if self.batch_id is not None:
                raise BlockingIOError("batch occupied")
            return ("autopilot_foreground" if start.get("autopilot") is True else "manual"), None, None
        if not self.pending or not isinstance(ticket, str) or not secrets.compare_digest(ticket, self.pending[0]):
            raise ValueError("invalid ticket")
        _, item, route, case, planned = self.pending
        self.pending = None
        if (start.get("route_id") != route or start.get("case_sha256") != case
                or case and route_digest(start.get("planned_route")) != planned):
            raise ValueError("ticket route")
        return "autopilot_background", self.batch_id, item


class WalkEvidence:
    def __init__(self, start, ownership):
        mode, batch, item = ownership.claim(start)
        self.automatic = mode != "manual"
        self.hidden_since = self.lost_since = None
        self.last_pose = time.monotonic()
        self.reason = None
        self.phase = "CONNECT"
        self.arrival_at_s = None
        self.route_clock = self.unactivated_until = 0.0
        self.arrived_end = False
        self.fidelity = dict(sensor_gaps=0, max_pose_gap_ms=0, hidden_ms=0,
                             gl_renderer="", max_path_deviation_m=0)
        self.fields = dict(control_mode=mode, batch_id=batch, batch_item_id=item,
                           takeover_at_s=None, route_started_at_s=None, fidelity=self.fidelity)
        if not self.automatic:
            return
        plan = start["planned_route"]
        # Older offline fault packs also use terminal_drop. Preserve the original JSON.
        case_route(dict(plan, events=[
            dict(e, kind="packet_drop") if e["kind"] == "terminal_drop" else e for e in plan["events"]
        ]))
        if start.get("target") not in ("demo", "custom_ws") and any(
            e.get("when") or e["kind"] in ("wear_toggle", "gps_stale_replay", "camera_fault", "stray_hall_beacon") for e in plan["events"]
        ):
            raise ValueError("数字孪生事件仅支持 demo 或 custom_ws")
        if plan["venue_id"] != start["venue_id"] or plan["route_id"] != start["route_id"]:
            raise ValueError("route mismatch")
        renderer = str(start.get("gl_renderer") or "")[:512]
        if not renderer or (re.search("swiftshader|llvmpipe|software", renderer, re.I)
                            and start.get("allow_software") is not True):
            raise ValueError("hardware renderer required")
        self.fidelity["gl_renderer"] = renderer
        digest = route_digest(plan)
        self.ledger = [
            dict(index=i, kind=e["kind"], planned_s=None if "when" in e else e["t_s"], actual_s=None, requestId=None,
                 **({"when": e["when"]} if "when" in e else {}),
                 status="unsupported" if e["kind"] in UNSUPPORTED else "missed")
            for i, e in enumerate(plan["events"])
        ]
        self.fields.update(planned_route=plan, planned_route_sha256=digest, event_ledger=self.ledger)
        self.deadline = time.monotonic() + plan["duration_s"] + 480

    def progress(self, msg):
        if not self.automatic:
            return
        now = time.monotonic()
        if msg.get("hidden") and self.hidden_since is None:
            self.hidden_since = now
        if self.hidden_since is not None:
            self.fidelity["hidden_ms"] += round((now - self.hidden_since) * 1000)
            self.hidden_since = now if msg.get("hidden") else None
        self.lost_since = (self.lost_since or now) if msg.get("webgl_lost") else None
        for name in ("max_path_deviation_m", "hidden_ms"):
            x = msg.get(name, 0)
            if isinstance(x, (int, float)) and math.isfinite(x):
                self.fidelity[name] = max(self.fidelity[name], x)
        if self.fields["takeover_at_s"] is None and msg.get("takeover_at_s") is not None:
            self.fields["takeover_at_s"] = round(max(0, float(msg["takeover_at_s"])), 3)
        self.phase = msg.get("phase", self.phase)
        if self.phase == "READY" and self.arrival_at_s is None:
            self.arrival_at_s = msg.get("arrival_at_s")
        clock = msg.get("route_t_s")
        if type(clock) in (int, float) and self.route_clock <= clock <= self.fields["planned_route"]["duration_s"]:
            self.route_clock = clock
            # The route clock can expire while the player is still catching up to a corner.
            if self.phase == "CLOSING" and clock == self.fields["planned_route"]["duration_s"]:
                self.arrived_end = True
            until = msg.get("unactivated_until_s")
            if type(until) in (float, int) and 0 <= until <= clock:
                self.unactivated_until = until
        zero = msg.get("route_started_at_s")
        if self.fields["route_started_at_s"] is None and isinstance(zero, (int, float)) and 0 <= zero < math.inf:
            self.fields["route_started_at_s"] = zero
        if msg.get("visual_degraded"):
            self.fidelity["visual_degraded"] = True
        for e in msg.get("events", []):
            i = e["index"]
            if not isinstance(i, int) or not 0 <= i < len(self.ledger):
                continue
            row = self.ledger[i]
            if row["status"] == "unsupported":
                continue
            if e["status"] == "pending" and row["actual_s"] is None:
                row["actual_s"] = e.get("actual_s")
            if e["status"] not in ("missed", "failed", "executed", "skipped", "not_covered"):
                continue
            # Protocol events require a device-side receipt, even if the page reports success.
            if e["status"] == "executed" and row["kind"] not in ("turn_head", "crowd_shuffle", "detour_outside"):
                continue
            if row["status"] == "missed":
                row.update(status=e["status"], actual_s=e.get("actual_s"), reason=str(e.get("reason", ""))[:120])

    def scripted_event(self, key):
        if self.automatic and isinstance(key, str) and re.fullmatch(r"pilot:[0-9]{1,8}", key):
            index = int(key.split(":")[1])
            if index < len(self.ledger):
                return self.fields["planned_route"]["events"][index]
        return None

    def receipt(self, key, status, rid=None, *, acoustic=False):
        event = self.scripted_event(key)
        if not event or (event["kind"] == "ambient_bleed") != acoustic:
            return
        index = int(key.split(":")[1])
        if self.ledger[index]["status"] == "missed":
            self.ledger[index].update(status=status, requestId=rid)

    def finish(self, closing_status=None, *, twin_config=None, decisions=(), elapsed_s=0, route_t_s=None):
        if self.hidden_since is not None:
            self.fidelity["hidden_ms"] += round((time.monotonic() - self.hidden_since) * 1000)
            self.hidden_since = None
        if self.automatic:
            attached = {e["t_s"]: self.ledger[i] for i, e in enumerate(self.fields["planned_route"]["events"])
                        if e["kind"] == "user_question" and e.get("with_photo") and "when" not in e}
            for row in self.ledger:
                if row["kind"] == "photo_capture" and row["planned_s"] in attached:
                    question = attached[row["planned_s"]]
                    row.update({k: question[k] for k in ("status", "actual_s", "requestId")})
                if row["status"] == "missed" and row["actual_s"] is not None:
                    row.update(status="failed", reason="no_receipt")
                elif (twin_config is not None and row["status"] == "missed" and not row.get("reason")
                      and (self.fields["route_started_at_s"] is None or row["planned_s"] is None
                           or row["planned_s"] > self.route_clock)):
                    row.update(status="not_covered", reason="未抵达触发点")
            if twin_config is not None:
                duration = self.fields["planned_route"]["duration_s"]
                active = any(r.get("stage") == "activation" and r.get("automatic") is True and r.get("task_id")
                             and type(r.get("at_s")) in (int, float) for r in decisions)
                until = self.unactivated_until if active else self.route_clock
                commandless = twin_config.get("commandless_start", True)
                self.fields.update(route_elapsed_s=self.route_clock, route_completed=self.arrived_end,
                                   unactivated_route_windows=[dict(start_s=0, end_s=until)] if commandless and until else [],
                                   late_activation_recovery=bool(commandless and active and 0 < until < duration))
        reason = self.reason or "manual_stop"
        if self.fields["takeover_at_s"] is not None and reason in ("manual_stop", "normal_closing", "observation_complete"):
            reason = "takeover_stop"
        if self.automatic and reason in ("observation_complete", "normal_closing"):
            commandless = twin_config is not None and twin_config.get("commandless_start", True)
            root = next((r for r in reversed(decisions) if r.get("stage") in ("activation", "tour_root")), {})
            last = next((r for r in reversed(decisions) if r.get("stage") == "state"), {})
            if commandless and not (root.get("stage") == "activation" and root.get("automatic") is True
                                    and root.get("task_id") and isinstance(root.get("at_s"), (int, float))):
                reason = "auto_start_missed"
            elif reason == "observation_complete":
                duration = self.fields["planned_route"]["duration_s"]
                start = self.fields["route_started_at_s"]
                commission = last.get("commission_s")
                if (commandless and not twin_config.get("wait_for_end") and not last.get("ended")
                        and commission and duration < .8 * commission
                        and start is not None and self.phase == "SAVE"
                        and (elapsed_s >= start + duration if route_t_s is None else route_t_s >= duration)):
                    closing_status = "observation_window"
                else:
                    reason = "closing_timeout"
            elif twin_config is not None and not last.get("ended"):
                reason = "closing_timeout"
        complete = not self.automatic or (reason in ("normal_closing", "observation_complete") and self.phase == "SAVE")
        # Completion measures the simulator. The last director state measures the farewell.
        if self.automatic and reason == "normal_closing" and closing_status == "missed":
            reason = "closing_missed"
        self.reason = reason
        self.fields.update(completion="complete" if complete else "incomplete", end_reason=reason,
                           closing_status=closing_status)
