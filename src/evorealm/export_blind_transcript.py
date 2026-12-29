"""Export observable actions and played speech only. The resulting Markdown is for the blind judge."""
import argparse
from collections import Counter
import html
import json
import math
from pathlib import Path
import subprocess
import wave

from ._recording import load_run, offset_ms, run_path, speeches
from .bootstrap_examples import add_runs_dir
from .cases import HASH, ROOT
from .photo_pack import strip_jpeg_metadata, validate_jpeg
from .tts_minimax import estimate_speech_seconds

ROLES = dict(tour="主动导览", qa="实时问答", control="调节确认", ack_filler="接话短句",
             recognition="点位识别", other="语音回复")


def probe_audio_duration(path: Path):
    if not path.is_file():
        return None
    if path.suffix.lower() == ".wav":
        try:
            with wave.open(str(path), "rb") as wf:
                rate = wf.getframerate()
                if rate > 0:
                    seconds = wf.getnframes() / float(rate)
                    if math.isfinite(seconds) and seconds > 0:
                        return seconds
        except (OSError, wave.Error):
            pass
    try:
        seconds = float(subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of",
             "default=noprint_wrappers=1:nokey=1", str(path)], stderr=subprocess.DEVNULL, timeout=5))
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    return seconds if math.isfinite(seconds) and seconds > 0 else None


def heard_text(path, speech):
    text, played, record = speech["text"], speech["played"], speech["record"]
    if not played or played <= .15 and speech["phase"] != "finished":
        return "（无可辨识播音）"
    if speech["phase"] == "finished":
        return text or "（原文缺失）"
    heard = record.get("played_text")
    if heard and text.startswith(heard) and len(heard) < len(text):
        return heard + "……"
    if not text:
        return "（原文缺失）"
    rel_audio = record.get("mp3") or record.get("audio") or record.get("wav") or ""
    audio_file = (path / rel_audio).resolve() if rel_audio else None
    duration = (
        probe_audio_duration(audio_file)
        if audio_file and audio_file.is_relative_to(path) and audio_file.suffix.lower() in (".mp3", ".wav", ".m4a", ".ogg")
        else None
    )
    # Streaming cancellation may leave only a fragment. Do not expose a whole unplayed script.
    if duration is not None and duration > played:
        note = f"按已存音频 {duration:.1f} 秒比例估算"
    else:
        duration = max(estimate_speech_seconds(text, max_s=None), played)
        note = "按中英文自然语速比例估算"
    n = max(1, min(len(text) - 1, int(len(text) * played / duration)))
    return f"{text[:n]}……（{note}）"


def clock(t):
    minutes, tenths = divmod(max(0, round(t * 10)), 600)
    return f"{minutes:02d}:{tenths / 10:04.1f}"


def quote(text):
    # Keep utterances inside a single quoted line, including Markdown links in spoken input.
    return html.escape(" ".join(text.splitlines()), quote=False).replace("[", "&#91;")


def route_events(path, manifest):
    planned = manifest.get("planned_route") or {}
    if isinstance(planned, dict) and planned.get("events"):
        return planned["events"]
    sha = manifest.get("case_sha256")
    sources = [path / "route.json"]
    if isinstance(sha, str) and HASH.fullmatch(sha):
        sources.append(path.parent.parent / "sim_cases" / sha / "route.json")
    for source in sources:
        if source.is_file() and (events := json.loads(source.read_bytes()).get("events")):
            return events
    return (manifest.get("route") or {}).get("events", [])


def visitor_events(run, events):
    m, wire = run["manifest"], run["wire"]
    offset, zero = offset_ms(run), m.get("route_started_at_s") or 0
    actions = m.get("actions") or []
    ledger = {r["index"]: r for r in m.get("event_ledger") or []}
    bindings = {a["key"]: a["requestId"] for a in actions if a.get("key") and a.get("requestId")}
    # A failed photo may still have an executed text-only request.
    fallback = {a["requestId"] for a in actions if a.get("photo_fallback_to_text") and a.get("requestId")}
    photos, failed, delivered, planned_texts = set(), set(), set(), Counter()
    for cap in (m.get("capture_results") or []) + run["frames_index"]:
        key = cap.get("key") or ""
        rid = cap.get("requestId") or bindings.get(key)
        if not rid and key.startswith("pilot:") and key[6:].isdigit():
            rid = ledger.get(int(key[6:]), {}).get("requestId")
        if rid and (cap.get("status") == "delivered" or cap.get("ok") is True):
            delivered.add(rid)
        elif rid and (cap.get("status") == "failed" or cap.get("ok") is False):
            failed.add(rid)
    # Autopilot shares a receipt for simultaneous photo_capture and with_photo question.
    attached = {e["t_s"] for e in events if e.get("kind") == "user_question"
                and e.get("with_photo") and "when" not in e}
    for i, event in enumerate(events):
        receipt = ledger.get(i, {})
        if ledger and receipt.get("status") != "executed":
            continue
        rid = receipt.get("requestId") or bindings.get(f"pilot:{i}")
        if event.get("with_photo"):
            if rid:
                photos.add(rid)
            elif event.get("text"):
                planned_texts[event["text"].strip()] += 1
        if receipt.get("status") == "executed":
            at = receipt.get("actual_s")
            at = zero + (at if at is not None else event.get("t_s", 0))
            if event["kind"] == "photo_capture" and ("when" in event or event.get("t_s") not in attached):
                yield at, "游客拍照"
            elif event["kind"] == "crowd_shuffle":
                yield at, f"人群密度改变，持续约 {event.get('duration_s')} 秒"
            elif event["kind"] == "detour_outside":
                yield at, f"游客暂离展厅约 {event.get('duration_s')} 秒"
            elif event["kind"] == "turn_head":
                yield at, "游客转头"
    noise = {r["acoustic"]["requestId"] for r in wire if (r.get("acoustic") or {}).get("requestId")}
    noise.update(a["requestId"] for a in (m.get("acoustic_events") or run["summary"].get("anomalies") or [])
                 if a.get("requestId"))
    frames = [(row, row.get("frame") or row) for row in wire]
    questions = Counter((f["payload"].get("text") or "").strip() for _, f in frames
                        if f.get("type") == "user.event" and f.get("payload"))
    for a in m.get("injected_actions") or []:
        if a.get("status") not in (None, "executed", "degraded_text_only"):
            continue
        kind, params = a.get("kind"), a.get("params") or {}
        rid, duration = a.get("requestId"), params.get("duration_s")
        if rid and a.get("status") == "degraded_text_only":
            fallback.add(rid)
        if rid and params.get("with_photo"):
            photos.add(rid)
        if rid and kind == "ambient_bleed":
            noise.add(rid)
        if a.get("status") not in ("executed", "degraded_text_only"):
            continue
        labels = dict(pause_here=f"游客停步约 {duration} 秒", turn_head=f"游客转头约 {duration} 秒",
                      pace_scale=f"步速改为 {params.get('scale')} 倍，持续约 {duration} 秒",
                      crowd_burst=f"周围人群密度改变约 {duration} 秒",
                      network_disconnect=f"短暂断网约 {duration} 秒", photo_capture="游客拍照")
        if kind == "network_disconnect" and any(r.get("type") == "network" and "offline" in r for r in actions):
            continue
        if kind in labels:
            yield a["actual_s"] if a.get("actual_s") is not None else a["at_s"], labels[kind]
    worn_actions = [a for a in actions if a.get("type") == "unworn" and "value" in a]
    for a in actions:
        if a.get("ms") is None:
            continue
        at = max(0, (a["ms"] - offset) / 1000)
        if a.get("type") == "unworn" and "value" in a:
            yield at, "游客摘下眼镜" if a["value"] else "游客重新戴上眼镜"
        elif a.get("type") == "network" and "offline" in a:
            yield at, "网络断开" if a["offline"] else "开始重连"
    wearing = True
    for row, frame in frames:
        payload = frame.get("payload") or {}
        at = max(0, (row["ms"] - offset) / 1000) if row.get("ms") is not None else row.get("t_s", 0)
        if frame.get("type") == "user.event":
            rid, text = payload.get("requestId"), (payload.get("text") or "").strip()
            photo = any(payload.get(k) for k in ("imageUrl", "image_url", "image", "captureId", "capture_id"))
            photo = photo or payload.get("scene") == "intention" or rid in photos
            photo = photo or rid in delivered
            if payload.get("scene") == "stop":
                if payload.get("origin") == "user":
                    yield at, "游客轻触镜腿打断播报"
                else:
                    yield at, "游客停稳触发识别"
            elif text:
                if rid in noise or payload.get("origin") in ("ambient_bleed", "ambient_asr_bleed"):
                    yield at, f"路人串音「{quote(text)}」"
                    continue
                label = "是" if photo else "否"
                if rid in fallback or (rid in failed and rid not in delivered):
                    label = "失败改纯文字"
                elif not photo and planned_texts[text]:
                    label = "是（据剧本推定）" if questions[text] == planned_texts[text] else "未知"
                yield at, f"游客开口「{quote(text)}」（带拍照：{label}）"
        elif (frame.get("type") == "state.report" or payload.get("event") == "state_change") and "wearing" in payload:
            if not worn_actions and payload["wearing"] != wearing:
                wearing = payload["wearing"]
                yield at, "游客重新戴上眼镜" if wearing else "游客摘下眼镜"


def build_blind_package(run_id, out_path, runs_dir=ROOT / "sim_runs", *, include_frames=False):
    path = run_path(runs_dir, run_id)
    run = load_run(path, diagnostics=False)
    m = run["manifest"]
    if "playback" not in m or not run["wire"]:
        raise ValueError("缺少 playback 或协议记录，不能生成盲评实录")
    timeline = list(visitor_events(run, route_events(path, m)))
    last_end = 0
    for speech in sorted(speeches(run), key=lambda s: s["start"]):
        start, end, played = speech["start"], speech["end"], speech["played"]
        if start > last_end:
            timeline.append((last_end, f"眼镜静默 {start - last_end:.1f} 秒"))
        end = end if end is not None else start + (played or 0)
        last_end = max(last_end, end)
        phase = {"interrupted": "被打断", "finished": "播完", "failed": "播放失败"}.get(speech["phase"], "结束状态未知")
        audio = f"{played:.2f} 秒" if played is not None else "未知"
        timeline.append((start, f"眼镜【{ROLES[speech['role']]}】至 {clock(end)}，播出 {audio}，{phase}\n"
                                f"  > {quote(heard_text(path, speech))}"))
    duration = m.get("duration_s")
    if duration and duration > last_end:
        timeline.append((last_end, f"眼镜静默 {duration - last_end:.1f} 秒"))
    out = Path(out_path)
    if out.resolve().is_relative_to(path):
        raise ValueError("请将盲评输出保存在原始回放目录以外")
    out.parent.mkdir(parents=True, exist_ok=True)
    if include_frames:
        stills = [f for f in run["frames_index"] if f.get("image_source") == "render_3d"
                  and f.get("status") == "delivered" and f.get("frame_path")]
        for index, f in enumerate(stills[:8], 1):
            src = (path / f["frame_path"]).resolve()
            if src.is_relative_to(path / "frames") and src.is_file():
                image = validate_jpeg(strip_jpeg_metadata(src.read_bytes()))
                folder = out.with_suffix(".frames")
                folder.mkdir(exist_ok=True)
                target = folder / f"{index:02}.jpg"
                target.write_bytes(image)
                timeline.append((f["t_s"], f"![现场视角](<{folder.name}/{target.name}>)"))
    title = "合成示例 · 不作体验证据" if m.get("evidence") == "synthetic_demo" else "现场实录"
    lines = [f"# {title}", "", f"录制时长 {duration if duration is not None else '未知'} 秒。中断处文字可能为估算。", ""]
    lines.extend(f"- **[{clock(t)}]** {item}" for t, item in sorted(timeline, key=lambda pair: pair[0]))
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="evorealm blind-export", description=__doc__)
    parser.add_argument("run_id")
    parser.add_argument("out", type=Path)
    parser.add_argument("--include-frames", action="store_true", help="Copy up to eight anonymized 3D stills alongside the file")
    add_runs_dir(parser)
    args = parser.parse_args(argv)
    try:
        build_blind_package(args.run_id, args.out, args.runs_dir, include_frames=args.include_frames)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    print(args.out)


if __name__ == "__main__":
    main()
