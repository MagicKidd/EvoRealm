"""Read Studio's published records without consulting a live service or Agent tree."""
import json
from pathlib import Path


def run_path(runs_dir, run_id):
    root = Path(runs_dir).resolve()
    path = (root / run_id).resolve()
    if path.parent != root or path.name != run_id:
        raise ValueError("请传单个 run_id，目录用 --runs-dir 指定")
    if not (path / "manifest.json").is_file():
        raise ValueError(f"未找到完整回放 {path}/manifest.json")
    return path


def rows(path):
    if not path.exists():
        return []
    records = []
    with path.open(encoding="utf-8") as stream:
        for number, line in enumerate(stream, 1):
            if line.strip():
                try:
                    record = json.loads(line)
                except ValueError as exc:
                    raise ValueError(f"{path.name}:{number} JSON 无效") from exc
                if not isinstance(record, dict):
                    raise ValueError(f"{path.name}:{number} 需要 JSON 对象")
                records.append(record)
    return records


def load_run(path, *, diagnostics=True):
    wire = path / "wire_real.jsonl"
    if not wire.exists():
        wire = path / "wire.jsonl"
    frames = path / "frames/index.json"
    summary = path / "summary.json"
    run = dict(manifest=json.loads((path / "manifest.json").read_bytes()), wire=rows(wire),
               frames_index=json.loads(frames.read_bytes()) if frames.exists() else [],
               summary=json.loads(summary.read_bytes()) if summary.exists() else {})
    if diagnostics:
        run.update(decisions=rows(path / "decisions.jsonl"), trace=rows(path / "trace.jsonl"))
    return run


def offset_ms(run):
    offset = run["manifest"].get("offset_ms")
    if offset is not None:
        return offset
    return min((w["ms"] - w["t_s"] * 1000 for w in run["wire"]
                if w.get("ms") is not None and (w.get("t_s") or 0) > 0), default=0)


def speeches(run):
    """Join by message, never request. A filler and its answer share a request."""
    offset = offset_ms(run)
    payloads = {}
    for row in run["wire"]:
        frame = row.get("frame") or row
        if frame.get("type") == "presentation.command" and frame.get("messageId"):
            payloads[frame["messageId"]] = frame.get("payload") or {}
    for p in run["manifest"].get("playback") or []:
        start = p.get("playing_at_ms")
        if start is None:
            continue
        reply = p.get("reply") or {}
        end = p.get("ended_at_ms")
        if end is None:
            end = reply.get("ended_at_ms")
        played = p.get("actual_audio_s")
        if played is None and end is not None:
            played = max(0, (end - start) / 1000)
        payload = payloads.get(p.get("messageId"), {})
        meta = payload.get("responseMeta") or payload.get("response_meta") or {}
        source = next((obj[k] for obj in (p, p.get("responseMeta") or p.get("response_meta") or {}, payload, meta)
                       for k in ("speech_source", "speechSource") if obj.get(k)), None)
        expert = p.get("expert") or meta.get("expert")
        if (p.get("ack_filler") or p.get("ackFiller") or payload.get("ack_filler") or payload.get("ackFiller")
                or (payload.get("metadata") or {}).get("ack_filler") or (payload.get("metadata") or {}).get("ackFiller")
                or source == "ack_filler" or expert == "ack_filler"):
            role = "ack_filler"
        elif source == "control" or expert == "control":
            role = "control"
        elif expert == "tour" or (not expert and source in ("proactive", "ble")):
            role = "tour"
        elif expert == "proactive_guide":
            role = "recognition"
        elif source == "qa" or expert in ("qa", "auto_knowledge", "direct_reply", "vision", "explain", "knowledge"):
            role = "qa"
        else:
            role = "other"
        yield dict(start=max(0, (start - offset) / 1000), end=max(0, (end - offset) / 1000) if end is not None else None,
                   played=played, role=role, phase=reply.get("phase", p.get("phase")),
                   text=payload.get("text") or p.get("text") or p.get("played_text") or "", record=p)
