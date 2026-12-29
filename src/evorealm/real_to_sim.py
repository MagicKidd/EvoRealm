"""Read exported device samples locally. Never infer a scan, route or movement from a silence."""

import csv
import json
import math
import re
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

from .schemas import EventSpec, dump


def timestamp(row):
    for name, scale in (
        ("timestamp_ms", 1),
        ("ts_ms", 1),
        ("t_ms", 1),
        ("t_s", 1000),
        ("timestamp", None),
        ("ts", None),
        ("sampleElapsedMs", 1),
    ):
        if row.get(name) not in (None, ""):
            value = str(row[name])
            try:
                n = float(value)
            except ValueError:
                dt = datetime.fromisoformat(value)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                return round(dt.timestamp() * 1000)
            return round(n * (scale or (1 if abs(n) >= 1e11 else 1000)))
    raise ValueError("缺采样时间")


def flag(value):
    return {"true": True, "false": False, "1": True, "0": False}[str(value).lower()]


def number(value):
    n = float(value)
    if not math.isfinite(n):
        raise ValueError("非有限测量值")
    return n


def fields(row, converters):
    return {k: convert(row[k]) for k, convert in converters.items() if row.get(k) not in (None, "")}


def android(line, kind):
    stamp = re.search(r"\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d+)?", line)
    if not stamp:
        return None
    row = dict(re.findall(r"(\w+)\s*[=:]\s*([^\s,)\]]+)", line), timestamp=stamp[0])
    if kind == "motion":
        if "Motion output changed" in line or "heartbeat running=" in line:
            states = re.findall(r"\[([A-Z_]+)\]", line)
            if states:
                row["trustedState"] = states[-1]
        return row if "trustedState" in row else None
    if "scan cycle candidates=" in line:
        entries = re.findall(r"([\w-]+)-(\d+)-(\d+)\(dist=([\d.]+),\s*rssi=(-?\d+(?:\.\d+)?)\)", line)
        if not entries and not re.search(r"candidates=\[(?:none)?\]", line):
            raise ValueError("无法识别候选信标")
        row["beacon"] = [
            dict(bluetoothSn=sn, major=m, minor=n, distance=d, rssi=r) for sn, m, n, d, r in entries
        ]
    elif "scan cycle total=0" in line:
        row["beacon"] = []
    elif "bluetoothSn" not in row:
        return None
    return row


def records(path, kind):
    with path.open(encoding="utf-8-sig", newline="") as f:
        first = f.readline().strip()
        f.seek(0)
        csv_file = path.suffix == ".csv" or first.split(",")[0] in (
            "timestamp",
            "timestamp_ms",
            "ts",
            "t_s",
            "ts_ms",
            "t_ms",
        )
        for line_no, item in enumerate(csv.DictReader(f) if csv_file else f, 1):
            try:
                if isinstance(item, dict):
                    row = item
                elif item.lstrip().startswith("{"):
                    row = json.loads(item)
                else:
                    row = android(item, kind)
                if row:
                    yield timestamp(row), row
            except (ValueError, TypeError, KeyError) as exc:
                raise ValueError(f"{path.name} 第 {line_no} 行格式错误") from exc


def rows_for(root, path, prefix, kind):
    paths = [Path(path)] if path else sorted(root.glob(prefix + "_*.log")) if root else []
    for file in paths:
        yield from records(file, kind)


class RealLog:
    def __init__(self, root=None, *, motion_log=None, beacon_log=None, frames_dir=None):
        root = Path(root) if root else None
        samples = []
        states = []
        for ms, row in rows_for(root, motion_log, "motion", "motion"):
            state = row["trustedState"]
            if state not in ("STOPPED", "NORMAL_WALK", "SLOW_WALK", "FAST_WALK", "UNKNOWN"):
                raise ValueError("未知端侧运动状态")
            payload = dict(
                event="motion",
                trustedState=state,
                **fields(
                    row,
                    dict(suspectedSlowMoving=flag, movementEvidence=flag, sampleElapsedMs=int, motionSeq=int),
                ),
            )
            sensor = fields(
                row,
                dict(
                    rms=number,
                    gyroPeak=number,
                    gyro_peak=number,
                    activeRatio=number,
                    cadenceHz=number,
                    captureStable=flag,
                ),
            )
            samples.append((ms, payload, sensor))
            states.append((ms, state))
        scans = {}
        for ms, row in rows_for(root, beacon_log, "beacon_scanner", "ble"):
            meta = fields(row, dict(scanSeq=int, sampleElapsedMs=int))
            items = row.get("beacon", row.get("beacons"))
            if isinstance(items, str) and items:
                items = json.loads(items)
            if items is None or items == "":
                items = [] if flag(row.get("empty", False)) else [row]
            if isinstance(items, dict):
                items = [items]
            key = ms, meta.get("scanSeq")
            scan = scans.setdefault(key, dict(event="ble", source="glasses", beacon=[], **meta))
            for b in items:
                if not b.get("bluetoothSn"):
                    raise ValueError("信标缺 bluetoothSn，空扫请明确给出空数组")
                scan["beacon"].append(
                    dict(
                        bluetoothSn=str(b["bluetoothSn"]),
                        **fields(b, dict(major=int, minor=int, rssi=number, distance=number)),
                    )
                )
        samples.extend((ms, p, {}) for (ms, _), p in scans.items())
        frames = []
        folder = Path(frames_dir) if frames_dir else root / "frames" if root else None
        if frames_dir or (folder and folder.is_dir()):
            index = next((p for p in (folder / "index.jsonl", folder / "index.csv") if p.exists()), None)
            if not index:
                raise ValueError("帧目录缺 index.jsonl 或 index.csv")
            for ms, row in records(index, "frame"):
                path = (folder / row["frame_path"]).resolve()
                if not path.is_relative_to(folder.resolve()) or not path.is_file():
                    raise ValueError("帧路径越界或不存在")
                frames.append((ms, path, row))
        times = [a[0] for a in samples + frames]
        if not times:
            raise ValueError("无可用的实采记录")
        if min(times) < 1e11 <= max(times):
            raise ValueError("同一跑次不能混用绝对时间与相对时间")
        self.origin = min(times)
        self.duration = (max(times) - self.origin) // 1000 + 1
        self.ticks = defaultdict(list)
        self.frames = defaultdict(list)
        for ms, p, s in sorted(samples, key=lambda a: a[0]):
            self.ticks[(ms - self.origin) // 1000].append((ms - self.origin, p, s))
        for ms, path, row in sorted(frames, key=lambda a: a[0]):
            self.frames[(ms - self.origin) // 1000].append((ms - self.origin, path, row))
        rssi = defaultdict(list)
        for scan in scans.values():
            for b in scan["beacon"]:
                if "rssi" in b:
                    rssi[b["bluetoothSn"]].append(b["rssi"])
        values = [x for group in rssi.values() for x in group]
        states.sort(key=lambda s: s[0])
        changes = Counter(a + "->" + b for (_, a), (_, b) in zip(states, states[1:]) if a != b)
        self.calibration = dict(
            origin_ms=self.origin,
            duration_s=self.duration,
            scan_count=len(scans),
            empty_scan_rate=sum(not s["beacon"] for s in scans.values()) / len(scans) if scans else None,
            rssi_samples=len(values),
            rssi_stddev_db=statistics.pstdev(values) if len(values) >= 2 else None,
            rssi_stddev_by_sn={k: statistics.pstdev(v) if len(v) >= 2 else None for k, v in rssi.items()}
            or None,
            motion_samples=len(states),
            motion_transitions=sum(changes.values()) if len(states) >= 2 else None,
            transition_counts=dict(changes) if len(states) >= 2 else None,
            frame_count=len(frames),
        )

    def prepare(self, route, folder):
        self.calibration["derived_sample_elapsed_ms_count"] = 0
        dump(folder / "calibration.json", self.calibration)
        ref = route.waypoints[0].model_copy(
            update=dict(gait="STOPPED", note="参考原点 · 未实测位置", crowd_density=0)
        )
        return route.model_copy(
            update=dict(
                duration_s=self.duration,
                title="实采日志回放",
                waypoints=[ref, ref.model_copy(update=dict(t_s=self.duration))],
                crowd_agents=[],
                events=[EventSpec(t_s=t, kind="photo_capture") for t in self.frames],
            )
        )

    def second(self, t, previous):
        device = dict(
            previous
            or dict(
                trusted_state=None,
                suspected_slow_moving=None,
                movement_evidence=None,
                conversion_match=None,
                movement_lag_s=None,
            )
        )
        sensor = dict(rms=None, gyro_peak=None, capture_stable=None)
        for _, p, s in self.ticks.get(t, ()):
            if p["event"] == "motion":
                device.update(
                    trusted_state=p["trustedState"],
                    suspected_slow_moving=p.get("suspectedSlowMoving"),
                    movement_evidence=p.get("movementEvidence"),
                )
                sensor.update(
                    rms=s.get("rms"),
                    gyro_peak=s.get("gyroPeak", s.get("gyro_peak")),
                    capture_stable=s.get("captureStable"),
                    active_ratio=s.get("activeRatio"),
                    cadence_hz=s.get("cadenceHz"),
                )
        return sensor, device

    def capture(self, t, seq, pos, stable):
        ms, path, row = self.frames[t][seq - 1]
        attrs = dict(
            frame_source="real_log", elapsed_ms=ms, **fields(row, dict(occlusion=number, blur=number))
        )
        for key in ("anchors", "anchor_labels"):
            v = row.get(key) or []
            attrs[key] = json.loads(v) if isinstance(v, str) else v
        attrs.setdefault("occlusion", None)
        attrs.setdefault("blur", None)
        with Image.open(path) as image:
            return image.convert("RGB").resize((480, 270)), attrs

    def submit(self, t, d, visual, pos):
        # Ties use sensor order, then shutter. Never send a fabricated heartbeat or auto capture.
        samples = [(ms, p) for ms, p, _ in self.ticks.get(t, ())]
        samples.extend((ms, row) for ms, _, row in self.frames.get(t, ()))
        for ms, raw in sorted(samples, key=lambda v: v[0]):
            if "frame_path" in raw:
                stable = raw.get("capture_stable")
                url = visual.capture(t, pos, flag(stable) if stable not in (None, "") else None)
                visual.frames[url].update(mode="recorded", uploaded_s=t)
                if d.condition.device_profile == "full_motion_ble":
                    d.send(event="photo_capture", imageUrl=url)
                else:
                    d.user("", scene="stop", imageUrl=url, captureMode="normal")
                continue
            p = raw.copy()
            if p["event"] == "motion" and d.condition.device_profile == "v10_legacy":
                continue
            if not d.condition.ble.scan_seq_enabled:
                p.pop("scanSeq", None)
            if (p["event"] == "motion" or "scanSeq" in p) and "sampleElapsedMs" not in p:
                p["sampleElapsedMs"] = ms
                self.calibration["derived_sample_elapsed_ms_count"] += 1
            d.send(**p)
