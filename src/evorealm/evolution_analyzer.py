"""Offline TourSim evidence. Count director log events, never their Studio projections."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
import subprocess

from ._recording import load_run, rows, run_path, speeches
from .bootstrap_examples import add_runs_dir
from .cases import ROOT

WEB = Path(__file__).resolve().parent / "studio/web"
# Import the same pure functions the Studio replay page uses. No copied thresholds.
EXAMINE = """
import {readFileSync} from 'node:fs'
import {examineRun} from './redlines.js'
import {twinSummary} from './twin.js'
import {compareRuns} from './diff.js'
const runs = JSON.parse(readFileSync(0, 'utf8'))
if (runs.length === 2) {
  console.log(JSON.stringify(compareRuns(...runs)))
} else {
  const [run] = runs, twin = twinSummary(run)
  const {verdict, applicable, examiner_version, rules, issues, speech_shares} = examineRun(run)
  console.log(JSON.stringify({verdict, applicable, examiner_version, rules, issues, speech_shares,
    twin_decisions: twin?.decisions, activation_delay_s: twin?.delay,
    frame_protocol: twin?.frame_protocol, frame_tasks: twin?.frame_tasks}))
}
"""


def examine(*runs):
    result = subprocess.run(["node", "--experimental-default-type=module", "--input-type=module", "-e", EXAMINE],
                            cwd=WEB, input=json.dumps(runs, ensure_ascii=False).encode(), capture_output=True, timeout=60)
    if result.returncode:
        raise ValueError(f"Studio JS: {result.stderr.decode(errors='replace')[:600]}")
    return json.loads(result.stdout)


def is_writer(row):
    return (row.get("log_source") or row.get("source") or row.get("model")) == "writer"


def times(calls):
    samples = sorted(r["llm_ms"] for r in calls if type(r.get("llm_ms")) in (int, float) and r["llm_ms"] >= 0)
    n = len(samples)
    return dict(n=n, avg=round(sum(samples) / n, 2) if n else None,
                p50=samples[math.ceil(n * .5)-1] if n else None,
                p90=samples[math.ceil(n * .9)-1] if n else None, max=samples[-1] if n else None)


def director_report(agent, decisions):
    # 'logical' can restart with a new actor. Each emitted log is a distinct invocation.
    logs = [r for r in agent if r.get("event") == "tour.director"]
    calls = [r for r in logs if not is_writer(r)]
    writers = [r for r in logs if is_writer(r)]
    reasons, fallbacks, degraded = Counter(), Counter(), Counter()
    first = recovered = retried = 0
    for r in calls:
        reject = r.get("reject")
        fallback = r.get("fallback") or r.get("fallback_reason")
        reason = r.get("compose_degraded_reason")
        if reject:
            reasons[reject] += 1
        if fallback:
            fallbacks[fallback] += 1
        if reason:
            degraded[reason] += 1
        retry = bool(r.get("compose_retry")) or (r.get("backend_calls") or 0) > 1
        retried += retry
        if fallback or reason or not r.get("action") or r.get("backend_calls") == 0 or r.get("rate_limited"):
            continue
        if retry:
            recovered += 1
        elif not reject:
            first += 1
    states = [r for r in decisions if r.get("stage") == "state"]
    physical = [r["physical_attempts"] for r in calls if type(r.get("physical_attempts")) is int]
    report = dict(llm_calls=len(calls), first_pass=first, first_pass_rate=first / len(calls) if calls else None,
                  rejects=reasons, reject_count=reasons.total(), retried=retried, retry_recovered=recovered,
                  compose_degraded_reasons=degraded, fallbacks=fallbacks, fallback_count=fallbacks.total(),
                  latency_ms=times(calls), physical_attempts_known=sum(physical), missing_physical_rows=len(calls)-len(physical),
                  backend_calls=sum(r.get("backend_calls") or 0 for r in calls),
                  writer_rows=len(writers), writer_origins=Counter(r.get("decision_origin") or "unknown" for r in writers),
                  models=Counter(r.get("model") or "unknown" for r in calls),
                  expressions_or_actions=Counter(r.get("expression") or r.get("action") or "unknown" for r in calls),
                  max_adjustments=max((r.get("adjustments_count") or 0 for r in states), default=None),
                  commissions_s=sorted({r["commission_s"] for r in states if r.get("commission_s") is not None}))
    for kind in ("authored", "compose"):
        report[f"avg_{kind}_ms"] = times([r for r in calls if r.get("expression") == kind])["avg"]
    return report, calls


def speech_split(played, duration):
    seconds = Counter()
    for speech in played:
        seconds[speech["role"]] += speech["played"] or 0
    result = {}
    for key, value in (("active_tour", seconds["tour"]), ("fg_qa", seconds["qa"]),
                       ("fg_control", seconds["control"]), ("ack_filler", seconds["ack_filler"]),
                       ("other", seconds["other"] + seconds["recognition"]), ("total_spoken", seconds.total())):
        result[key + "_s"] = round(value, 3)
        result[key + "_pct"] = round(100 * value / duration, 2) if duration and duration > 0 else None
    result["missing_duration"] = sum(p["played"] is None for p in played)
    return result


def path_delta(wire):
    last = {}
    packets = with_path = points = errors = 0
    for row in wire:
        frame = row.get("frame") or row
        payload = frame.get("payload") or {}
        if frame.get("type") != "environment.event" or payload.get("event") != "motion":
            continue
        packets += 1
        epoch = payload.get("walkEpoch")
        with_path += bool(payload.get("pathDelta"))
        for point in payload.get("pathDelta") or []:
            seq = point.get("seq")
            points += 1
            if type(seq) is not int or seq <= last.get(epoch, 0):
                errors += 1
            else:
                last[epoch] = seq
    return dict(motion_packets=packets, packets_with_pathDelta=with_path, points_total=points, seq_violations=errors)


def watchdogs(calls, decisions, played):
    # Only Studio's projection has the session-relative clock. Agent at_ms is Unix time.
    timed = [r for r in decisions if r.get("stage") == "director_call_v1" and not is_writer(r)
             and isinstance(r.get("at_s"), (float, int))]
    late = sum(r["at_s"] >= 1800 and "standby" in (r.get("action"), r.get("expression")) for r in timed)
    watched = {"M16", "M31", "F04", "F42"}
    mentions = []
    for speech in played:
        if not speech["played"]:
            continue
        text = speech["record"].get("played_text") or speech["text"]
        if any(word in text for word in ("八千", "8000", "六千", "6000", "生漆", "夯土", "隔墙", "战袍", "项羽")):
            mentions.append(dict(at_s=speech["start"], preview=text[:100], phase=speech["phase"],
                                 has_hedge=any(w in text for w in ("可能", "推测", "大约", "大多", "一般认为"))))
    return dict(director_calls=len(calls), near_80_cap=len(calls) >= 65,
                post_30m_standbys=late if timed else None, timed_call_rows=len(timed),
                hedge_audit=dict(watched_director_rows=[r.get("id") for r in calls if r.get("id") in watched],
                                 script_mentions=mentions))


def analyze_run(run_id, runs_dir=ROOT / "sim_runs"):
    path = run_path(runs_dir, run_id)
    run = load_run(path)
    manifest = run["manifest"]
    agent = rows(path / "agent.jsonl")
    decisions = run["decisions"]
    report, calls = director_report(agent, decisions)
    played = list(speeches(run))
    exam = examine(run)
    frame_path = path / "frame_requests.jsonl"
    protocol = manifest.get("frame_protocol") or {}
    if frame_path.exists():
        requests = rows(frame_path)
        protocol = dict(total=len(requests), terminal_status=Counter(r.get("terminal_status") or "unknown" for r in requests))
    statuses = protocol.get("terminal_status")
    attached = [r for r in calls if r.get("photo", r.get("had_photo")) is True]
    match = Counter("true" if r.get("match") is True else "false" if r.get("match") is False else "unknown"
                    for r in attached)
    proxy = rows(path / "proxy_audit.jsonl")
    watchdog = watchdogs(calls, decisions, played)
    missing = [f for f in ("agent.jsonl", "wire_real.jsonl", "trace.jsonl", "decisions.jsonl", "frame_requests.jsonl",
                           "proxy_audit.jsonl", "frames/index.json") if not (path / f).exists()]
    if "agent.jsonl" in missing:
        report = None
        watchdog.update(director_calls=None, near_80_cap=None)
    return dict(run_id=run_id, evidence=manifest.get("evidence"), agent_head=manifest.get("agent_head"), method_version=manifest.get("method_version"),
                duration_s=manifest.get("duration_s"), completion=manifest.get("completion"),
                end_reason=manifest.get("end_reason"), missing_files=missing,
                speech_ratio_split=speech_split(played, manifest.get("duration_s")) if "playback" in manifest else None,
                three_link_attribution=report, path_delta_wire=path_delta(run["wire"]) if run["wire"] else None,
                visual_funnel=dict(frame_requests=protocol.get("total"), terminal_status=statuses,
                                   frame_delivered=statuses.get("delivered", 0) if statuses is not None else None,
                                   frame_tasks=exam.get("frame_tasks"), llm_calls_with_photo=len(attached) if report else None,
                                   match=match if report else None, visual_matched_calls=match["true"] if report else None),
                proxy_hygiene=dict(upstream_fallthrough=sum(r.get("upstream_status") is not None for r in proxy),
                                   errors=sum(bool(r.get("blocked") or r.get("transport_error") or r.get("status")
                                                   not in (200, None)) for r in proxy),
                                   timeout_events=[r["event"] for r in agent if "timeout" in r.get("event", "").lower()]),
                redteam_watchdogs=watchdog, examiner=exam)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="evorealm analyze", description=__doc__)
    parser.add_argument("run_id", nargs="+")
    parser.add_argument("--compare", action="store_true", help="Use Studio compareRuns on reference and candidate")
    add_runs_dir(parser)
    args = parser.parse_args(argv)
    if args.compare and len(args.run_id) != 2:
        parser.error("--compare requires two run IDs")
    try:
        if args.compare:
            result = examine(*(load_run(run_path(args.runs_dir, key)) for key in args.run_id))
        else:
            result = [analyze_run(key, args.runs_dir) for key in args.run_id]
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
