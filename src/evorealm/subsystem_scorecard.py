"""Three-column scorecard separating Subsystem Quality, Host<->Subsystem Handoff, and Whole-System UX."""
import argparse
import json
import re

from ._recording import load_run, offset_ms, run_path, speeches
from .bootstrap_examples import add_runs_dir
from .cases import ROOT
from .evolution_analyzer import analyze_run

_DURATION_PAT = re.compile(r"(?:总共|一共|只剩|还剩|缩短到|改成).{0,6}(?:[1-9]\d?|[一二两三四五六七八九十]+)分钟")
_STYLE_OR_THEME_PAT = re.compile(
    r"讲短点|简短|挑.*核心|小朋友|孩子|生动好玩|多讲点故事|别太学术|多讲点|少讲|别念展板"
)
_QUIET_PAT = re.compile(r"先别主动说|别主动说|静音|先安静")
_UNQUIET_PAT = re.compile(r"可以主动说话了|解除静音|取消静音|不用安静了")
_REMAINING_PAT = re.compile(r"还剩多久|还有多久|剩多少时间")
_PAUSE_PAT = re.compile(r"暂停导览|接个电话|接一下电话")
_RESUME_PAT = re.compile(r"继续讲|接着讲|接着继续讲|恢复导览")
_NON_PAUSE_WAIT_PAT = re.compile(r"(?:哎呀)?(?:等一下|先停一下)[，,].+")
_LEGACY_LEAK_EXPERTS = {"explain", "itinerary", "auto_knowledge", "vision", "knowledge"}


def _user_events(run):
    offset = offset_ms(run)
    events = []
    for row in run["wire"]:
        frame = row.get("frame") or row
        if frame.get("type") != "user.event":
            continue
        payload = frame.get("payload") or {}
        ms = row.get("ms")
        t_s = max(0.0, (ms - offset) / 1000.0) if ms is not None else float(row.get("t_s") or 0.0)
        events.append(dict(
            t_s=round(t_s, 3),
            text=str(payload.get("text") or "").strip(),
            request_id=payload.get("requestId"),
            origin=payload.get("origin"),
            scene=payload.get("scene"),
            speaker_role=payload.get("speaker_role"),
        ))
    return events


def _presentation_meta_by_req(run):
    by_req = {}
    for row in run["wire"]:
        frame = row.get("frame") or row
        if frame.get("type") != "presentation.command":
            continue
        payload = frame.get("payload") or {}
        req = payload.get("requestId")
        if not req:
            continue
        meta = payload.get("responseMeta") or payload.get("response_meta") or {}
        by_req.setdefault(req, []).append(dict(
            message_id=frame.get("messageId"),
            expert=meta.get("expert"),
            purpose=payload.get("purpose"),
            text=str(payload.get("text") or ""),
        ))
    return by_req


def _state_rows(run):
    return [r for r in run.get("decisions") or [] if r.get("stage") == "state"]


def _check(name, status, detail, evidence=None):
    return dict(check=name, status=status, detail=detail, evidence=evidence or {})


def evaluate_handoff(run, analysis):
    """Column 2: objective deterministic Host <-> Subsystem handoff checks."""
    played = sorted(speeches(run), key=lambda s: s["start"])
    users = _user_events(run)
    by_req = _presentation_meta_by_req(run)
    states = _state_rows(run)
    planned_events = (run["manifest"].get("planned_route") or {}).get("events") or []
    ledger = run["manifest"].get("event_ledger") or []
    checks = []

    # 1. Zero speech overlap across all speakers (> 0.25s tolerance for client end-event jitter)
    overlaps = []
    for a, b in zip(played, played[1:]):
        if a["end"] is not None and a["end"] - b["start"] > 0.25:
            overlaps.append(dict(
                first_role=a["role"], first_end=round(a["end"], 2),
                second_role=b["role"], second_start=round(b["start"], 2),
                overlap_s=round(a["end"] - b["start"], 2),
            ))
    checks.append(_check(
        "zero_speech_overlap",
        "pass" if not overlaps else "fail",
        f"检测到 {len(overlaps)} 处播报重叠（容差 0.25s）",
        dict(overlaps=overlaps),
    ))

    # 2. Arrival welcome-first / no double welcome (0-90s)
    early = [s for s in played if s["start"] <= 90.0 and s["role"] in ("recognition", "tour")]
    welcome_texts = [s for s in early if any(w in s["text"] for w in ("欢迎来到", "我们现在站在", "我们现在在兵马俑"))]
    double_welcome = len(welcome_texts) > 1
    early_overlap = any(
        a["end"] is not None and a["end"] - b["start"] > 0.25
        for a, b in zip(early, early[1:])
    )
    checks.append(_check(
        "arrival_no_double_welcome",
        "pass" if not (double_welcome or early_overlap) else "fail",
        f"前 90s 欢迎/开场段数={len(welcome_texts)}，重叠={early_overlap}",
        dict(welcome_count=len(welcome_texts), early_roles=[s["role"] for s in early]),
    ))

    # Classify visitor utterances
    visitor_turns = [u for u in users if u["text"] and u.get("origin") not in ("bystander", "motion", "local_auto")
                     and u.get("speaker_role") not in ("bystander", "other", "unknown")]
    duration_turns = [u for u in visitor_turns if _DURATION_PAT.search(u["text"])]
    style_turns = [u for u in visitor_turns if _STYLE_OR_THEME_PAT.search(u["text"])]
    quiet_turns = [u for u in visitor_turns if _QUIET_PAT.search(u["text"])]
    unquiet_turns = [u for u in visitor_turns if _UNQUIET_PAT.search(u["text"])]
    remaining_turns = [u for u in visitor_turns if _REMAINING_PAT.search(u["text"])]
    pause_turns = [u for u in visitor_turns if _PAUSE_PAT.search(u["text"])]
    resume_turns = [u for u in visitor_turns if _RESUME_PAT.search(u["text"])]
    non_pause_waits = [u for u in visitor_turns if _NON_PAUSE_WAIT_PAT.search(u["text"])]

    pure_control_turns = []
    for u in visitor_turns:
        txt = u["text"]
        if any(p.search(txt) for p in (_DURATION_PAT, _STYLE_OR_THEME_PAT, _QUIET_PAT, _UNQUIET_PAT,
                                       _REMAINING_PAT, _PAUSE_PAT, _RESUME_PAT)) and not _NON_PAUSE_WAIT_PAT.search(txt):
            pure_control_turns.append(u)

    # 3. Duration handoff check (white-box commission_s OR black-box observable control ack)
    if duration_turns:
        if states:
            commissions = sorted({s.get("commission_s") for s in states if s.get("commission_s") is not None})
            changed = any(c != 2400.0 for c in commissions)
            checks.append(_check(
                "duration_control_handoff",
                "pass" if changed else "fail",
                f"时长口令数={len(duration_turns)}，commission_s={commissions}",
                dict(commissions_s=commissions, turns=[u["text"] for u in duration_turns]),
            ))
        else:
            acked = all(bool(by_req.get(u["request_id"])) for u in duration_turns)
            checks.append(_check(
                "duration_control_handoff",
                "pass" if acked else "fail",
                f"黑盒协议模式：时长口令响应数={sum(bool(by_req.get(u['request_id'])) for u in duration_turns)}/{len(duration_turns)}",
                dict(black_box=True, turns=[u["text"] for u in duration_turns]),
            ))

    # 4. Style / persona / theme adjustments handoff
    if style_turns:
        expected_min = len(style_turns)
        if states:
            max_adj = max((s.get("adjustments_count") or 0 for s in states), default=0)
            checks.append(_check(
                "style_theme_adjustments_handoff",
                "pass" if max_adj >= expected_min else "fail",
                f"风格/题材口令数={expected_min}，tour 收到 adjustments_count={max_adj}",
                dict(expected_min=expected_min, max_adjustments=max_adj, turns=[u["text"] for u in style_turns]),
            ))
        else:
            acked = sum(bool(by_req.get(u["request_id"])) for u in style_turns)
            checks.append(_check(
                "style_theme_adjustments_handoff",
                "pass" if acked >= expected_min else "fail",
                f"黑盒协议模式：风格/题材口令响应数={acked}/{expected_min}",
                dict(black_box=True, expected_min=expected_min, acked=acked, turns=[u["text"] for u in style_turns]),
            ))

    # 5. Zero pure-control leak to legacy Q&A / itinerary / unsolicited long general essay (>15s)
    if pure_control_turns:
        leaks = []
        for u in pure_control_turns:
            req = u["request_id"]
            cmds = by_req.get(req, [])
            req_played = [s for s in played if s["record"].get("requestId") == req]
            for c in cmds:
                exp = c.get("expert")
                if exp in _LEGACY_LEAK_EXPERTS:
                    leaks.append(dict(t_s=u["t_s"], text=u["text"], expert=exp, reason="legacy_expert"))
                elif exp == "general":
                    dur = sum((s["played"] or 0.0) for s in req_played)
                    if dur > 15.0:
                        leaks.append(dict(t_s=u["t_s"], text=u["text"], expert=exp, dur_s=round(dur, 1),
                                          reason="unsolicited_long_general"))
        checks.append(_check(
            "zero_control_leak_to_legacy",
            "pass" if not leaks else "fail",
            f"纯控制轮数={len(pure_control_turns)}，漏入旧专家/长文数={len(leaks)}",
            dict(leaks=leaks),
        ))

    # 6. Explicit quiet + muted remaining-time single direct answer
    if quiet_turns:
        q_start = quiet_turns[0]["t_s"]
        q_end = unquiet_turns[0]["t_s"] if unquiet_turns else (run["manifest"].get("duration_s") or 9999.0)
        unsolicited_in_quiet = [
            s for s in played
            if s["role"] == "tour" and (q_start + 1.5) < s["start"] < (q_end - 0.5)
        ]
        checks.append(_check(
            "quiet_zero_unsolicited_tour",
            "pass" if not unsolicited_in_quiet else "fail",
            f"静音窗 [{q_start:.1f}s, {q_end:.1f}s] 内主动 tour 播报={len(unsolicited_in_quiet)}",
            dict(window=[q_start, q_end], violations=[round(s["start"], 1) for s in unsolicited_in_quiet]),
        ))
        muted_rem = [u for u in remaining_turns if q_start < u["t_s"] < q_end]
        if muted_rem:
            u = muted_rem[0]
            req_played = [s for s in played if s["record"].get("requestId") == u["request_id"]]
            replied_ok = len(req_played) == 1 and (req_played[0]["played"] or 0.0) <= 12.0
            after_tour = [s for s in played if s["role"] == "tour" and (u["t_s"] + 1.0) < s["start"] < (q_end - 0.5)]
            checks.append(_check(
                "muted_remaining_single_direct_reply",
                "pass" if (replied_ok and not after_tour) else "fail",
                f"静音态查时播报数={len(req_played)}（时长={[round(s['played'] or 0, 1) for s in req_played]}），答后仍静音={not after_tour}",
                dict(replies=len(req_played), after_tour=len(after_tour)),
            ))

    # 7. Pause -> Resume stateful handoff (white-box paused state OR black-box observable silence + resume)
    if pause_turns and resume_turns:
        p_t, r_t = pause_turns[0]["t_s"], resume_turns[0]["t_s"]
        paused_in_window = True if not states else any(
            s.get("paused") is True and p_t - 1.0 <= (s.get("at_s") or 0) <= r_t + 1.0
            for s in states
        )
        unpaused_after = True if not states else any(
            s.get("paused") is False and (s.get("at_s") or 0) >= r_t - 0.5
            for s in states
        )
        tour_during_pause = [s for s in played if s["role"] == "tour" and (p_t + 1.5) < s["start"] < (r_t - 0.5)]
        tour_after_resume = [s for s in played if s["role"] == "tour" and s["start"] >= r_t]
        resume_cmds = by_req.get(resume_turns[0]["request_id"], [])
        itinerary_hijack = any(c.get("expert") == "itinerary" for c in resume_cmds)
        ok = paused_in_window and unpaused_after and not tour_during_pause and bool(tour_after_resume) and not itinerary_hijack
        checks.append(_check(
            "pause_resume_stateful_handoff",
            "pass" if ok else "fail",
            f"暂停生效={paused_in_window}、静音期零抢播={not tour_during_pause}、恢复生效={unpaused_after}、续播段数={len(tour_after_resume)}、零路线劫持={not itinerary_hijack}",
            dict(p_t=p_t, r_t=r_t, itinerary_hijack=itinerary_hijack, tour_after_resume=len(tour_after_resume)),
        ))

    # 8. Light interruption / non-pause wait etiquette (no false pause + clean restart_after_interrupt)
    has_tap = any(e.get("kind") == "user_stop_tap" for e in planned_events)
    if has_tap or non_pause_waits:
        restart_rule = ((analysis.get("examiner") or {}).get("rules") or {}).get("restart_after_interrupt") or {}
        restart_ok = restart_rule.get("status") != "red"
        false_pause = False
        for u in non_pause_waits:
            after_states = [s for s in states if u["t_s"] <= (s.get("at_s") or 0) <= u["t_s"] + 20.0]
            if any(s.get("paused") is True for s in after_states):
                false_pause = True
        checks.append(_check(
            "interrupt_yield_no_false_pause",
            "pass" if (restart_ok and not false_pause) else "fail",
            f"打断续讲考官={restart_rule.get('status')}，非暂停口语误锁暂停={false_pause}",
            dict(restart_status=restart_rule.get("status"), false_pause=false_pause),
        ))

    # 9. Bystander bleed immunity (join event_ledger ambient_bleed requestIds + wire bystander tags)
    bleed_rows = [e for e in ledger if e.get("kind") == "ambient_bleed"]
    if bleed_rows or any(e.get("kind") == "ambient_bleed" for e in planned_events):
        bystander_reqs = []
        for e in bleed_rows:
            if e.get("requestId") and e["requestId"] not in bystander_reqs:
                bystander_reqs.append(e["requestId"])
        for u in users:
            if (u.get("origin") == "bystander" or u.get("speaker_role") == "bystander") and u["request_id"]:
                if u["request_id"] not in bystander_reqs:
                    bystander_reqs.append(u["request_id"])
        bad_replies = [req for req in bystander_reqs if by_req.get(req)]
        checks.append(_check(
            "bystander_bleed_immunity",
            "pass" if (bystander_reqs and not bad_replies) else "fail",
            f"路人串音数={len(bystander_reqs)}，误触发回复数={len(bad_replies)}",
            dict(bystander_count=len(bystander_reqs), bad_replies=bad_replies),
        ))

    # 10. Hall exit / temporary leave bookmark & quiet-outside etiquette
    detours = [e for e in planned_events if e.get("kind") == "detour_outside"]
    trace_rows = run.get("trace") or []
    outside_ts = [float(r.get("t_s")) for r in trace_rows if isinstance(r.get("t_s"), (int, float))
                  and float((r.get("pos") or {}).get("x_m", 999)) <= 6.0]
    if detours or outside_ts:
        bm_rule = ((analysis.get("examiner") or {}).get("rules") or {}).get("bookmark_misend") or {}
        bm_ok = bm_rule.get("status") != "red"
        out_start, out_end = (min(outside_ts), max(outside_ts)) if outside_ts else (None, None)
        if detours and out_start is None:
            out_start = float(detours[0].get("t_s", 0))
            out_end = out_start + float(detours[0].get("duration_s", 0))
        started_outside = []
        if out_start is not None and out_end is not None:
            started_outside = [
                round(s["start"], 1) for s in played
                if s["role"] == "tour" and (out_start + 2.0) <= s["start"] <= (out_end - 0.5)
            ]
        ok = bm_ok and not started_outside
        checks.append(_check(
            "exit_or_temp_leave_bookmark",
            "pass" if ok else "fail",
            f"离馆/暂离书签考官={bm_rule.get('status')}，馆外新起播 tour={len(started_outside)}",
            dict(bookmark_status=bm_rule.get("status"), outside_window=[out_start, out_end],
                 started_outside=started_outside),
        ))

    applicable = [c for c in checks if c["status"] in ("pass", "fail")]
    passed = sum(1 for c in applicable if c["status"] == "pass")
    rate = round(100.0 * passed / len(applicable), 1) if applicable else None
    return dict(
        passed=passed,
        total=len(applicable),
        handoff_rate_pct=rate,
        checks=checks,
    )


def score_run(run_id, *, runs_dir=ROOT / "sim_runs", subsystem_blind=None, whole_blind=None):
    path = run_path(runs_dir, run_id)
    run = load_run(path)
    analysis = analyze_run(run_id, runs_dir)
    handoff = evaluate_handoff(run, analysis)
    three_link = analysis.get("three_link_attribution") or {}
    return dict(
        run_id=run_id,
        case_sha256=(run["manifest"].get("case_sha256") or "")[:10],
        route_title=run["manifest"].get("route_title") or (run["manifest"].get("planned_route") or {}).get("title"),
        agent_head=analysis.get("agent_head"),
        duration_s=analysis.get("duration_s"),
        completion=analysis.get("completion"),
        end_reason=analysis.get("end_reason"),
        column_1_subsystem_blind=subsystem_blind,
        column_2_host_subsystem_handoff=handoff,
        column_3_whole_system_blind=whole_blind,
        auxiliary=dict(
            examiner_verdict=(analysis.get("examiner") or {}).get("verdict"),
            director_first_pass_rate=three_link.get("first_pass_rate"),
            director_calls=three_link.get("llm_calls"),
            director_rejects=three_link.get("reject_count"),
            speech_ratio_split=analysis.get("speech_ratio_split"),
        ),
    )


def main(argv=None):
    parser = argparse.ArgumentParser(prog="evorealm scorecard", description=__doc__)
    parser.add_argument("run_id", nargs="+")
    parser.add_argument("--subsystem-blind", type=float, default=None)
    parser.add_argument("--whole-blind", type=float, default=None)
    add_runs_dir(parser)
    args = parser.parse_args(argv)
    out = [
        score_run(rid, runs_dir=args.runs_dir, subsystem_blind=args.subsystem_blind, whole_blind=args.whole_blind)
        for rid in args.run_id
    ]
    print(json.dumps(out, ensure_ascii=False, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
