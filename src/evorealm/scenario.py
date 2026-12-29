"""Strict authoring contract and deterministic route schedule for Pit 1."""
import json
import math
from pathlib import Path
import re
import subprocess
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from .photo_pack import ID
from .schemas import CameraFaults, V1Faults

BASE = Path(__file__).resolve().parent
PIT = BASE / "venues/pit1"
WEB = BASE / "studio/web"
POINTS = json.loads((PIT / "scenario_points.json").read_bytes())
DENSITY = dict(low=.2, normal=.46, peak=.8, wall=.95, rail=.46)
SPEED = dict(slow=580, normal=1200, fast=1630)
MINUTES = [5, 10, 15, 20, 30, 40, 45, 50, 55]
Identifier = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,31}$")]
Seconds = Annotated[int, Field(ge=1)]
HalfSeconds = Annotated[float, Field(ge=.5, multiple_of=.5)]
NonNegative = Annotated[float, Field(ge=0, allow_inf_nan=False)]
Tag = Literal["clear", "occluded", "backlit", "motion_blur", "crowd_wall"]
PAUSE_COMMANDS = {"安静", "继续讲", "继续导览"}
DETAIL_COMMANDS = {
    "简短点", "短一点", "讲短点", "少讲点", "后面少讲点", "后面讲少点", "后面讲少一点",
    "正常讲", "恢复正常", "正常讲解", "后面讲多点", "后面讲多一点", "后面讲详细点",
    "后面多讲点", "多讲点", "详细点", "详细一点", "讲详细点",
}
DURATION_PREFIX = (r"(?:导览|参观|逛|游览|讲解)(?:时长)?(?:改为|改成|缩短到|延长到|调整到)?"
                   r"|缩短到|延长到|改讲|调整到|改为|改成")
LEGACY_DURATION = re.compile(r"(?:" + DURATION_PREFIX + r")\s*[\d零一二两三四五六七八九十百]+\s*分钟")
DURATION_COMMAND = re.compile(
    r"(?:" + DURATION_PREFIX + r"|再讲|再逛|再看|我?(?:只剩|就剩|还剩|还有))"
    r"\s*(?:[1-9]\d{0,2}|[一二两三四五六七八九十百][零一二两三四五六七八九十百]*)\s*分钟了?(?:[，,]?(?:挑精华讲|讲重点|简短点))?"
)


class Problem(ValueError):
    def __init__(self, code, detail, path="", ids=(), minimum=None, available=None):
        super().__init__(detail)
        self.data = dict(ok=False, code=code, detail=detail, path=path, ids=list(ids),
                         min_duration_s=minimum, available_s=available)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Signal(Strict):
    ble: Literal["strong", "standard", "weak", "poor"]
    wifi: Literal["full", "good", "weak", "poor"]


class BaseEnv(Strict):
    voice: Literal["female-shaonv", "tiexin_nanyou"]
    noise: Literal["quiet", "hall", "peak"]
    signal: Signal
    crowd: Literal["low", "normal", "peak"]
    photo_pack: Annotated[str, Field(pattern=ID)] | None
    photo_size: Literal["480×270", "720×720"]
    auto_capture: bool
    natural_head: bool
    approach_from_east: bool
    lighting: Literal["normal", "bright", "dim"] = "normal"


class TwinOptions(Strict):
    commandless_start: bool = True
    wait_for_end: bool = False
    # Omit the default so existing frozen manifests still verify byte for byte.
    wait_for_activation: bool = Field(default=False, exclude_if=lambda value: not value)
    head_yaw_enabled: bool = Field(default=False, exclude_if=lambda value: not value)
    entry_mode: Literal["east_arrival", "mid_visit_wear"] = "east_arrival"
    on_demand_capture: bool = True
    motion_auto_recog: bool = True
    stop_while_speaking: bool = False
    v1_faults: V1Faults = Field(default_factory=V1Faults)


class TwinEnv(BaseEnv, TwinOptions):
    target: Literal["demo", "custom_ws"] = "demo"
    profile: Literal["glasses_v1_digital_twin"] = "glasses_v1_digital_twin"
    agent_ws: str | None = Field(default=None, exclude_if=lambda value: not value)
    approach_from_east: bool = True
    auto_capture: bool = False

    @model_validator(mode="after")
    def entry(self):
        approach = self.entry_mode == "east_arrival"
        if "approach_from_east" in self.model_fields_set and self.approach_from_east != approach:
            raise ValueError("approach_from_east 与 entry_mode 冲突，可省略前者")
        self.approach_from_east = approach
        return self


class Stop(Strict):
    id: Identifier
    point: Literal[tuple(POINTS)]
    hold_s: Seconds | HalfSeconds | Literal["rest"]
    via: Literal["auto", "north", "south"] = "auto"
    pace: Literal["slow", "normal", "fast"] = "normal"
    resume_wait_s: int = Field(default=23, ge=20, le=25)
    gaze_offset_deg: int | None = Field(default=None, ge=-90, le=90)
    offset_m: float | None = Field(default=None, multiple_of=.001, allow_inf_nan=False)


class At(Strict):
    at_s: Annotated[int, Field(ge=0)] | HalfSeconds


class Relative(Strict):
    stop: Identifier
    offset_s: Annotated[int, Field(ge=0)] | HalfSeconds


class OnFrame(Strict):
    on_get_frame: Seconds
    offset_ms: int = Field(default=0, ge=0)


class DuringSpeech(Strict):
    after_speech_s: float = Field(gt=0, allow_inf_nan=False)


class OnSpeechEnd(Strict):
    on_speech_end: Seconds
    offset_s: NonNegative = 0


class Remaining(Strict):
    tour_remaining_window_s: list[NonNegative] = Field(min_length=2, max_length=2)

    @model_validator(mode="after")
    def ordered(self):
        low, high = self.tour_remaining_window_s
        if low >= high:
            raise ValueError("导览段剩余秒数窗口须为 [下限, 上限] 且下限小于上限")
        return self


class Event(Strict):
    id: Identifier
    when: At | Relative | OnFrame | DuringSpeech | OnSpeechEnd | Remaining


class Photo(Event):
    kind: Literal["photo_capture"]
    photo_tag: Tag | None = None


class Question(Event):
    kind: Literal["user_question"]
    text: str = Field(pattern=r"\S", max_length=1500)
    with_photo: bool = False
    asr_profile: Literal["clean", "light", "heavy"] | None = None
    photo_tag: Tag | None = None


class Command(Event):
    kind: Literal["user_command"]
    text: str = Field(pattern=r"\S", max_length=80)


class Action(Event):
    kind: Literal["remaining_time", "user_stop_tap", "stray_hall_beacon"]


class Fault(Event):
    kind: Literal["network_disconnect", "unworn", "background"]
    duration_s: Seconds


class Wear(Event):
    kind: Literal["wear_toggle"]
    wearing: bool


class StaleGPS(Event):
    kind: Literal["gps_stale_replay"]


class CameraFault(Event):
    kind: Literal["camera_fault"]
    v1_faults: CameraFaults


class Bleed(Event):
    kind: Literal["ambient_bleed"]
    fragment_id: str = Field(pattern=r"^b[1-8]$")


class Turn(Event):
    kind: Literal["turn_head"]
    yaw_deg: int = Field(ge=0, le=359)
    pitch_deg: int = Field(ge=-78, le=72)
    duration_s: int = Field(ge=2)


class Crowd(Event):
    kind: Literal["crowd_shuffle"]
    duration_s: Seconds
    level: Literal["low", "normal", "peak", "wall", "rail"]


class Intent(Strict):
    schema_version: Literal["tour_sim.scenario_intent.v1"]
    venue_id: Literal["pit1"]
    source_text: str = Field(pattern=r"\S", max_length=4096)
    title: str = Field(pattern=r"\S", max_length=80)
    guide_minutes: int | None = Field(json_schema_extra={"enum": [*MINUTES, None]})
    duration_s: int = Field(ge=1, le=3600)
    seed: int = Field(ge=0, le=4294967295)
    env: TwinEnv
    stops: list[Stop] = Field(min_length=1, max_length=128)
    events: list[Annotated[Photo | Question | Command | Action | Fault | Bleed | Turn | Crowd
                           | Wear | StaleGPS | CameraFault,
                           Field(discriminator="kind")]] = Field(max_length=256)

    @property
    def commandless(self):
        return isinstance(self.env, TwinEnv) and self.env.commandless_start

    @property
    def guide_seconds(self):
        return (self.guide_minutes or 0) * 60


KINDS = sorted(Intent.model_json_schema()["properties"]["events"]["items"]["discriminator"]["mapping"])


def parse(raw):
    env = raw.get("env") if isinstance(raw, dict) else None
    if isinstance(env, dict) and env.get("photo_size") in ("480x270", "720x720"):
        raw = dict(raw, env=dict(env, photo_size=env["photo_size"].replace("x", "×")))
    if isinstance(raw, dict) and isinstance(raw.get("events"), list):
        for i, event in enumerate(raw["events"]):
            if isinstance(event, dict) and isinstance(event.get("kind"), str) and event["kind"] not in KINDS:
                ident = event.get("id")
                raise Problem("E_UNSUPPORTED", "当前自动驾驶不能注入该动作", f"/events/{i}/kind",
                              [ident] if isinstance(ident, str) else [])
    try:
        obj = Intent.model_validate(raw)
    except ValidationError as exc:
        e = exc.errors()[0]
        path = "/" + "/".join(str(k) for k in e["loc"] if k not in KINDS and k not in ("demo", "custom_ws"))
        raise Problem("E_UNSUPPORTED" if e["type"] == "literal_error" else "E_SCHEMA", e["msg"], path) from None
    if obj.guide_minutes not in MINUTES and not (obj.commandless and obj.guide_minutes is None):
        raise Problem("E_UNSUPPORTED", "不支持该导览分钟数", "/guide_minutes")
    twin = isinstance(obj.env, TwinEnv)
    for i, event in enumerate(obj.events):
        if not twin and (isinstance(event, (Wear, StaleGPS, CameraFault)) or event.kind == "stray_hall_beacon"):
            raise Problem("E_UNSUPPORTED", "此动作仅支持数字孪生协议", f"/events/{i}/kind", [event.id])
        when = event.when
        if not twin and not (isinstance(when, At) and isinstance(when.at_s, int)
                             or isinstance(when, Relative) and isinstance(when.offset_s, int)):
            raise Problem("E_UNSUPPORTED", "动态触发和半秒刻度仅支持数字孪生协议", f"/events/{i}/when", [event.id])
        if isinstance(event, Command) and event.text not in PAUSE_COMMANDS:
            word = event.text.strip(" ，,。！!")
            if not twin or not (word in DETAIL_COMMANDS or DURATION_COMMAND.fullmatch(word)):
                raise Problem("E_UNSUPPORTED", "不支持该导览口令", f"/events/{i}/text", [event.id])
    ids = set()
    for item in [*obj.stops, *obj.events]:
        if item.id in ids:
            raise Problem("E_SCHEMA", "ID 重复", ids=[item.id])
        ids.add(item.id)
    exits = 0
    mid = isinstance(obj.env, TwinEnv) and obj.env.entry_mode == "mid_visit_wear"
    if mid and obj.stops[0].point == "exit":
        raise Problem("E_SCHEMA", "就地戴镜首站须在馆内", "/stops/0/point")
    for i, stop in enumerate(obj.stops):
        last = i == len(obj.stops)-1
        exits += stop.point == "exit"
        if not twin and (isinstance(stop.hold_s, float) or stop.gaze_offset_deg is not None or stop.offset_m is not None):
            raise Problem("E_UNSUPPORTED", "半秒停留、行进侧头和偏移仅支持数字孪生协议", f"/stops/{i}")
        if stop.gaze_offset_deg is not None and not i:
            raise Problem("E_SCHEMA", "首站没有入站行进段", f"/stops/{i}/gaze_offset_deg")
        if (not i and (not mid and stop.point != "east" or {"via", "pace"} & stop.model_fields_set)
                or stop.hold_s == "rest" and (not last or stop.point == "exit")
                or "resume_wait_s" in stop.model_fields_set and (stop.point != "exit" or last)
                or exits > 1):
            raise Problem("E_SCHEMA", "除中途戴镜外首站须为 east，首站不指定走法，rest 仅限馆内末站，续讲仅限一次中途离馆", f"/stops/{i}")
    return obj


def normalize(obj):
    doc = obj.model_dump()
    for i, stop in enumerate(doc["stops"]):
        for key in ("gaze_offset_deg", "offset_m"):
            if stop[key] is None:
                del stop[key]
        if not i:
            del stop["via"], stop["pace"]
        if stop["point"] != "exit" or i == len(doc["stops"])-1:
            del stop["resume_wait_s"]
    doc["events"] = [e.model_dump(exclude_none=True) for e in obj.events]
    return doc


def turn(a, b):
    degrees = math.hypot((b["yaw_deg"]-a["yaw_deg"]+180) % 360-180, b["pitch_deg"]-a["pitch_deg"])
    return max(2, math.ceil(degrees/90)) if degrees else 0


def xy(p):
    return p["x_m"], p["y_m"]


def stop_point(stop):
    point = POINTS[stop.point]
    if stop.offset_m is None:
        return point
    x = round(point["x_m"] + stop.offset_m, 3)
    if point["y_m"] not in (2.5, 69.5) or not 10.5 <= x <= 248:
        raise Problem("E_NO_PATH", "偏移须保持在北廊或南廊的通行轴上", ids=[stop.id])
    return dict(point, x_m=x, label=f'{point["label"]} {stop.offset_m:+g}m')


def paths(a, b, via):
    # Two simple paths around the four corridor axes, plus the west door spur.
    door = (10.5, 36)
    start, end = (door if p == (4, 36) else p for p in (a, b))
    ring = [(10.5, 2.5), (248, 2.5), (248, 69.5), (10.5, 69.5)]
    def position(p):
        x, y = p
        if y == 2.5:
            return x
        if x == 248:
            return 250+y
        if y == 69.5:
            return 600-x
        return 700-y
    nodes = sorted(set([*ring, start, end]), key=position)
    for order in (nodes, nodes[::-1]):
        seq = order[order.index(start):]+order[:order.index(start)]
        seq = seq[:seq.index(end)+1]
        if via != "auto" and not any(y == (2.5 if via == "north" else 69.5) for x, y in seq):
            continue
        yield ([a] if a != start else []) + seq + ([b] if b != end else [])


def travel(src, dest, stop):
    choices = []
    for nodes in paths(xy(src), xy(dest), stop.via):
        steps, length, turns, prev = [], 0, 0, src
        for (x, y), (u, v) in zip(nodes, nodes[1:]):
            direction = dict(yaw_deg=round(math.degrees(math.atan2(v-y, u-x))) % 360, pitch_deg=-5)
            if stop.gaze_offset_deg is not None:
                direction.update(yaw_deg=(direction["yaw_deg"]+stop.gaze_offset_deg) % 360,
                                 pitch_deg=dest["pitch_deg"])
            if dt := turn(prev, direction):
                steps.append((dt, direction, 0))
                turns += 1
            # Corridor offsets have millimetre precision. Discard floating subtraction noise.
            mm = round(math.hypot(u-x, v-y)*1000)
            length += mm
            steps.append((math.ceil(mm/SPEED[stop.pace]), dict(x_m=u, y_m=v), mm))
            prev = direction
        if dt := turn(prev, dest):
            steps.append((dt, dict(yaw_deg=dest["yaw_deg"], pitch_deg=dest["pitch_deg"]), 0))
            turns += 1
        choices.append(((sum(s[0] for s in steps), length, turns, str(nodes)), steps))
    if not choices:
        raise Problem("E_NO_PATH", "当前图无指定走廊安全解", ids=[stop.id])
    return min(choices, key=lambda c: c[0])[1]


def schedule(obj, warnings):
    density = DENSITY[obj.env.crowd]
    first = stop_point(obj.stops[0])
    points = [dict(t_s=0, gait="STOPPED", crowd_density=density, facing=first["label"], note="停留",
                   **{k: first[k] for k in ("x_m", "y_m", "yaw_deg", "pitch_deg")})]
    holds = {}
    for i, stop in enumerate(obj.stops):
        dest = stop_point(stop)
        if i:
            if stop.gaze_offset_deg is not None and xy(points[-1]) == xy(dest):
                raise Problem("E_CONFLICT", "行进侧头须有位移", ids=[stop.id])
            for dt, changes, mm in travel(points[-1], dest, stop):
                p = points[-1]
                if mm:
                    p.update(gait=stop.pace.upper()+"_WALK", facing="沿线", note="行进")
                    if stop.pace == "fast" and mm/dt < 1500:
                        warnings.append(f"{stop.id} 短路段低于 1.5 m/s")
                else:
                    p.update(facing="沿线", note="转身")
                points.append({**p, **changes, "t_s": p["t_s"]+dt, "gait": "STOPPED", "note": "停留"})
                if mm and stop.gaze_offset_deg is not None:
                    p["gaze_offset_deg"] = stop.gaze_offset_deg
        p = points[-1]
        p["facing"] = dest["label"]
        end = p["t_s"]+stop.hold_s if stop.hold_s != "rest" else max(p["t_s"]+1, obj.duration_s)
        holds[stop.id] = p["t_s"], end, p.copy()
        points.append(dict(p, t_s=end))
    # The unused tail is optional. Do not count an expanded rest as mandatory dwell.
    route_min = p["t_s"]+1 if stop.hold_s == "rest" else end
    budget(obj, max(route_min, obj.guide_seconds), route_min)
    if end != obj.duration_s:
        raise Problem("E_CONFLICT", "停留未填满时间，请调整末站或用 rest", "/duration_s")
    return points, holds


def budget(obj, minimum, route_min=None):
    if minimum > obj.duration_s:
        detail = (f"路径与停留至少{route_min}秒，导览至少{obj.guide_seconds}秒" if route_min
                  else f"计入暂停与恢复至少{minimum}秒")
        raise Problem("E_BUDGET", detail, "/duration_s", [s.id for s in obj.stops], minimum, obj.duration_s)


def events_for(obj, points, holds):
    timed, dynamic, detour, resume = [], [], None, None
    for i, s in enumerate(obj.stops[:-1]):
        if s.point != "exit":
            continue
        arrival, end, _ = holds[obj.stops[i+1].id]
        resume = arrival+s.resume_wait_s
        if resume >= end:
            raise Problem("E_CONFLICT", "回馆站停留不足以续讲", ids=[s.id])
        entry = next(k for k, p in enumerate(points) if p["x_m"] == 4)
        departure = max(k for k, p in enumerate(points) if p["x_m"] == 4)
        # Outside starts at x=8 before crossing beacon 585's x=7.8 boundary.
        a, b = points[entry-1]["t_s"], points[entry]["t_s"]
        c, d = points[departure]["t_s"], points[departure+1]["t_s"]
        detour = (math.floor(a+(b-a)*2.5/6.5), resume)
        start = math.ceil(a+(b-a)*2.5/6.5)
        timed.append((start, -2, s.id, dict(kind="detour_outside", duration_s=math.floor(c+(d-c)*4/6.5)-start)))
    for i, e in enumerate(obj.events):
        w = e.when
        if isinstance(e, Question):
            word = re.sub(r"^[\W_]+|[\W_]+$", "", e.text)
            if (word in PAUSE_COMMANDS or word in {"结束导览", "停止导览"} or word.startswith("开始导览")
                    or LEGACY_DURATION.fullmatch(word)
                    or isinstance(obj.env, TwinEnv) and (word in DETAIL_COMMANDS or DURATION_COMMAND.fullmatch(word))):
                raise Problem("E_CONFLICT", "提问不能使用导览控制口令，请改用对应动作或导览时长设置",
                              f"/events/{i}/text", [e.id])
            if e.photo_tag and not e.with_photo:
                raise Problem("E_SCHEMA", "照片标签需要带图", ids=[e.id])
        if not isinstance(w, (At, Relative)):
            if (isinstance(e, (Turn, Crowd)) or isinstance(e, Command) and e.text in PAUSE_COMMANDS
                    or getattr(e, "photo_tag", None)):
                raise Problem("E_UNSUPPORTED", "动态时刻不能预排转头、人群、暂停配对或实拍标签",
                              f"/events/{i}/when", [e.id])
            # The route envelope requires t_s. Only the observed trigger determines dispatch time.
            dynamic.append(dict(e.model_dump(exclude={"id"}, exclude_none=True), t_s=0))
            continue
        if isinstance(w, Relative):
            if w.stop not in holds:
                raise Problem("E_SCHEMA", "未知站点实例", f"/events/{i}/when")
            start, end, _ = holds[w.stop]
            t = start+w.offset_s
        else:
            t, end = w.at_s, obj.duration_s
        if t+getattr(e, "duration_s", 1) > end:
            raise Problem("E_CONFLICT", "事件越过站点或路线", ids=[e.id])
        if not obj.commandless and isinstance(e, Command) and e.text == "继续导览" and t == resume:
            continue
        timed.append((t, i, e.id, e.model_dump(exclude={"id", "when"}, exclude_none=True)))
    if resume is not None and not obj.commandless:
        timed.append((resume, -1, "resume", dict(kind="user_command", text="继续导览")))
    out, markers = [], {p["t_s"]: p for p in points}
    busy, quiet, pause, motion, photos = 0, None, 0, [], []
    last, fault = -1, None
    for t, _i, ident, data in sorted(timed):
        k, until = data["kind"], t+data.get("duration_s", 1)
        def conflict(reason, _ident=ident):
            raise Problem("E_CONFLICT", reason, ids=[_ident])
        queued_gps = k == "gps_stale_replay" and fault == "network_disconnect"
        if t == last or t < busy and k not in ("turn_head", "crowd_shuffle") and not queued_gps:
            conflict("同秒或故障恢复期间动作冲突")
        last = t
        if k in ("background", "unworn", "network_disconnect"):
            fault = k
            busy = until+2
            if busy > obj.duration_s:
                conflict("需留出恢复时间")
        if k == "user_command":
            if data["text"] == "安静":
                if quiet is not None or detour and detour[0] <= t <= resume:
                    conflict("静音重叠")
                quiet = t
            elif data["text"] in ("继续讲", "继续导览") and quiet is not None:
                if detour and quiet <= detour[0] <= t:
                    conflict("静音跨越西门")
                pause += t-quiet
                quiet = None
            elif data["text"] == "继续导览" and resume is not None and t != resume:
                conflict("续讲秒与回馆安排冲突")
        photo = k == "photo_capture" or data.get("with_photo")
        if k in ("turn_head", "crowd_shuffle") or photo:
            hold = next((h for h in holds.values() if h[0] <= t < h[1]), None)
            if not hold or until > hold[1] or hold[2]["x_m"] == 4:
                conflict("动作须在馆内停留期间")
            a, b, p = hold
            if (photo or k == "turn_head") and (obj.env.auto_capture or obj.env.natural_head):
                conflict("指定照片或转头须关闭随机头动与自动拍摄")
            if photo:
                if t-2 < a or t+2 > b:
                    conflict("照片前后各需停稳两秒")
                photos.append((t, ident))
                if k == "user_question":
                    out.append(dict(kind="photo_capture", t_s=t, **({"photo_tag": data["photo_tag"]} if data.get("photo_tag") else {})))
            else:
                turn_s = turn(p, data) if k == "turn_head" else 0
                lo, hi = t-turn_s, until+turn_s
                if lo < a or hi > b or any(lo < y and x < hi for x, y in motion):
                    conflict("动作含往返转身超出停留或重叠")
                motion.append((lo, hi))
                for second in (lo, t, until, hi):
                    markers.setdefault(second, dict(p, t_s=second))
                if k == "turn_head":
                    for second in (t, until):
                        markers[second].update(yaw_deg=data["yaw_deg"], pitch_deg=data["pitch_deg"])
                else:
                    level = data.pop("level")
                    data["crowd_density"] = DENSITY[level]
                    label = {"wall": "前排人墙堵停", "rail": "挤到栏杆前看展"}.get(level)
                    markers[t].update(crowd_density=DENSITY[level], facing=label or p["facing"], note=label or "停留")
        out.append(dict(data, t_s=t))
    if quiet is not None:
        raise Problem("E_CONFLICT", "安静后缺少恢复口令")
    budget(obj, obj.guide_seconds+pause+(resume-detour[0]+45 if detour else 0))
    points[:] = [markers[t] for t in sorted(markers)]
    for t, ident in photos:
        if any(t-2 < q["t_s"] and p["t_s"] < t+2 and turn(p, q) for p, q in zip(points, points[1:])):
            raise Problem("E_CONFLICT", "快门附近正在转头", ids=[ident])
    return out + dynamic


def geometry(route, env):
    try:
        args = dict(cwd=WEB, capture_output=True, text=True, encoding="utf8", check=True, timeout=15)
        payload = dict(venue=json.loads((PIT / "venue.json").read_bytes()), route=route,
                       env=env, targets=list(POINTS.values()))
        proc = subprocess.run(["node", "--experimental-default-type=module", "scenario_geometry.mjs"],
                              input=json.dumps(payload), **args)
        result = json.loads(proc.stdout)
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as exc:
        raise Problem("E_RUNTIME", "Node 几何模块启动失败或超时（需安装 Node.js >= 22.12 / Node.js >= 22.12 is required）") from exc
    if "code" in result:
        raise Problem(**result)
    return result["zones"]


def build(obj):
    warnings = []
    points, holds = schedule(obj, warnings)
    events = events_for(obj, points, holds)
    profile = dict(head_seed=obj.seed)
    if any(row["t_s"] % 1 for row in (*points, *events)):
        profile["timing"] = "half_second"
    if not obj.commandless:
        profile["start_command"] = f"开始导览{obj.guide_minutes}分钟"
    route = dict(schema_version="tour_sim.route.v1", venue_id=obj.venue_id, title=obj.title,
                 duration_s=obj.duration_s, waypoints=points, events=events, crowd_agents=[],
                 task_profile=profile)
    return route, warnings
