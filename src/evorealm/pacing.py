"""Shared Studio/offline accounting. All intervals are half-open session seconds."""
from collections import Counter, defaultdict

MISSING = "缺证"


def hold_category(state):
    kind = state.get("hold_kind")
    standby = state.get("standby_kind")
    if kind in ("bookmark", "transition", "free_view", "announced_free_view"):
        return "free_view" if kind == "announced_free_view" else kind
    if standby in ("free_view", "announced_free_view", "transition"):
        return "transition" if standby == "transition" else "free_view"
    return "standby" if standby or state.get("hold_reason_code") else kind


def withdrawals(value):
    for item in value if isinstance(value, list) else [value]:
        if isinstance(item, str) and item:
            yield item, None
        elif isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"]:
            code = item.get("reason_code")
            yield item["id"], code if isinstance(code, str) else None


def delivery_ledger(ids, decisions, playback, source, offset_ms=0):
    stages = ("planned", "candidate", "accepted_or_executed", "withdrawn_or_deferred", "started", "finished")
    rows = {}

    def include(i):
        if isinstance(i, str) and i and i not in rows:
            rows[i] = dict(id=i, **dict.fromkeys(stages, MISSING), evidence=[])

    for i in ids:
        include(i)
    receipts = {p["messageId"]: p for p in playback if p.get("messageId")}
    observations = []

    def mark(i, stage, reason, player_ms=None):
        if not isinstance(i, str) or not i:
            return
        include(i)
        row = rows[i]
        row[stage] = True
        at_s = d.get("at_s")
        if stage in ("started", "finished"):
            at_s = max(0, player_ms - offset_ms) / 1000 if type(player_ms) in (int, float) and offset_ms is not None else None
        row["evidence"].append(dict(stage=stage, reason=reason, at_s=at_s, message_id=d.get("message_id")))

    for d in decisions:
        include(d.get("id"))
        include(d.get("reserved"))
        extra = {k: d[k] for k in ("queue_ids", "authorized_ids", "pending_withdrawn", "trigger_reason",
                                    "reused_standby", "hold_reason_code", "standby_kind") if k in d}
        withdrawn = list(withdrawals(d.get("pending_withdrawn")))
        if "pending_withdrawn" in extra and not isinstance(extra["pending_withdrawn"], bool):
            extra["pending_withdrawn"] = [dict(id=i, reason_code=code) if code else i for i, code in withdrawn]
        if extra:
            observations.append(dict(at_s=d.get("at_s"), **extra))
        for i in d.get("mandatory_ids") or []:
            mark(i, "planned", "mandatory_script")
        for i in d.get("queue_ids") or []:
            mark(i, "planned", "queue")
        for i in d.get("authorized_ids") or []:
            mark(i, "candidate", "authorized")
        for i, code in withdrawn:
            mark(i, "withdrawn_or_deferred", code or "pending_withdrawn")
        delta = d.get("plan_delta") or {}
        for op in ("insert", "prefer", "defer", "omit"):
            for i in delta.get(op, []) if isinstance(delta.get(op), list) else []:
                if op in ("defer", "omit"):
                    include(i)
                    if isinstance(i, str) and i in rows:
                        rows[i]["evidence"].append(dict(stage="proposal", reason=op, at_s=d.get("at_s")))
                else:
                    mark(i, "planned", op)
        if d.get("action") in ("speak", "play", "candidate"):
            mark(d.get("id"), "candidate", "proposal")
        if d.get("stage") == "accepted":
            mark(d.get("id"), "accepted_or_executed", "device_command")
        if d.get("stage") != "started":
            continue
        i = d.get("reserved")
        mark(i, "accepted_or_executed", "started_receipt")
        p = receipts.get(d.get("message_id"), {})
        if type(p.get("playing_at_ms")) not in (int, float) or p.get("expert", "tour") != "tour":
            continue
        mark(i, "started", "player", p["playing_at_ms"])
        if (p.get("reply") or {}).get("phase") == "finished":
            mark(i, "finished", "finished_receipt", p.get("ended_at_ms"))
        elif (p.get("reply") or {}).get("phase") in ("failed", "interrupted") and i in rows and rows[i]["finished"] is not True:
            rows[i]["finished"] = False
    for row in rows.values():
        if row["started"] == MISSING and source == "offline_sim":
            row["started"] = row["finished"] = False
    counts = {k: sum(row[k] is True for row in rows.values()) for k in stages}
    plan_observed = any("queue_ids" in d or "mandatory_ids" in d or d.get("plan_delta") for d in decisions)
    return dict(source=source, denominator="script_items", total=len(rows), segments=list(rows.values()),
                planned_rate=counts["planned"]/len(rows) if rows and plan_observed else None,
                observations=observations, counts=counts,
                **{k+"_rate": counts[k]/len(rows) if rows else None for k in ("started", "finished")})


def silence_report(duration, spans, source):
    # Split at every endpoint, count each second once. A hold is context, never proof of consent.
    events = defaultdict(Counter)
    events.update({0.0: Counter(), duration: Counter()})
    for start, end, kind in spans:
        a, b = max(0, start), min(duration, end)
        if b > a:
            events[a][kind] += 1
            events[b][kind] -= 1
    active = Counter()
    timeline, gaps = [], []
    totals = Counter()
    order = ("tour", "foreground", "unknown_audio", "paused", "offline", "blocked", "bookmark",
             "startup", "capture", "recognition", "model", "question", "transition", "free_view", "standby", "hold")
    last = 0
    for t, changes in sorted(events.items()):
        if t > last:
            reasons = [k for k in order if active[k]]
            cause = reasons[0] if reasons else "unknown"
            quiet = cause not in ("tour", "foreground", "unknown_audio")
            review = quiet and cause not in ("paused", "offline", "blocked", "bookmark")
            totals[cause] += t-last
            info = dict(reason=cause, context=reasons, silent=quiet, needs_review=review)
            if timeline and all(timeline[-1][k] == v for k,v in info.items()):
                timeline[-1]["end_s"] = t
            else:
                timeline.append(dict(start_s=last, end_s=t, **info))
            if quiet:
                if not gaps or gaps[-1]["end_s"] != last:
                    gaps.append(dict(start_s=last, needs_review=False))
                gaps[-1].update(end_s=t, needs_review=review or gaps[-1]["needs_review"])
        active.update(changes)
        last = t
    for g in gaps:
        g["duration_s"] = round(g["end_s"] - g["start_s"], 6)
        g["screening_clue_40s"] = g["duration_s"] >= 40
    return dict(source=source, duration_s=duration, timeline=timeline, gaps=gaps,
                silence_s=round(sum(g["duration_s"] for g in gaps), 6),
                main_interruption_s=round(duration-totals["tour"]-totals["unknown_audio"], 6),
                foreground_s=round(totals["foreground"], 6), unknown_audio_s=round(totals["unknown_audio"], 6),
                longest_s=max((g["duration_s"] for g in gaps), default=0),
                needs_review=any(g["needs_review"] for g in gaps),
                screening_clue_40s=any(g["screening_clue_40s"] for g in gaps))


def studio_reports(m, decisions, frames, trace, duration, foreground_requests=()):
    def sec(ms):
        return (ms - m["offset_ms"]) / 1000

    spans = []
    for ms, rid, kind in foreground_requests:
        received = next((p["received_at_ms"] for p in m["playback"] if p.get("requestId") == rid
                         and p.get("received_at_ms") is not None), None)
        if received is not None:
            spans.append((sec(ms), sec(received), kind))
    for p in m["playback"]:
        start, end = p.get("playing_at_ms"), p.get("ended_at_ms")
        if start is not None:
            if end is None or end < start:
                spans.append((sec(start), duration, "unknown_audio"))
            else:
                spans.append((sec(start), sec(end), "tour" if p.get("expert") == "tour" else "foreground"))
        if p.get("received_at_ms") is not None and (start is not None or end is not None):
            spans.append((sec(p["received_at_ms"]), sec(start if start is not None else end), "startup"))
    states = [d for d in decisions if d.get("stage") == "state" and type(d.get("at_s")) in (int, float)]
    for d, nxt in zip(states, states[1:]+[{"at_s": duration}]):
        a,b = d["at_s"], nxt["at_s"]
        if d.get("paused"):
            spans.append((a,b,"paused"))
        kind = hold_category(d)
        if kind == "bookmark" and d.get("bookmark_remaining_s") is not None:
            b = min(b, a+d["bookmark_remaining_s"])
        if kind:
            spans.append((a,b,kind))
    for d in decisions:
        if (d.get("at_s") is not None and d.get("llm_ms") and d["stage"] in ("director_call_v1", "decision")
                and (d.get("log_source") or d.get("source") or d.get("model")) != "writer"):
            spans.append((d["at_s"]-d["llm_ms"]/1000, d["at_s"], "model"))
    for f in frames:
        if f.get("terminal_ms") is not None and f.get("capture_id"):
            spans.append((sec(f["downlink_ms"]), sec(f["terminal_ms"]), "capture"))
    for r in trace:
        if r.get("connected") is False:
            spans.append((r["t_s"],r["t_s"]+1,"offline"))
    flags = {}
    for action in m.get("actions", []):
        key = action.get("type")
        if key not in ("unworn", "background", "wear_toggle", "network") or "ms" not in action:
            continue
        on = action.get("offline") if key=="network" else action.get("value")
        if key == "wear_toggle":
            key, on = "unworn", not action.get("wearing")
        at = sec(action["ms"])
        if on:
            flags.setdefault(key,at)
        elif key in flags:
            spans.append((flags.pop(key),at,"offline" if key=="network" else "blocked"))
    for key,a in flags.items():
        spans.append((a,duration,"offline" if key=="network" else "blocked"))
    silence = silence_report(duration,spans,"studio_live")
    ledger = delivery_ledger(m["beat_titles"], decisions, m["playback"], "studio_live", m.get("offset_ms"))
    silence["observations"] = [r for r in ledger["observations"] if any(k in r for k in
                               ("standby_kind", "trigger_reason", "hold_reason_code", "reused_standby"))]
    return dict(silence_report=silence, delivery_ledger=ledger)
