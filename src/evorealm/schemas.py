"""TourSim v1 exchange documents. Coordinates in metres, clockwise from east."""

import json
import math
from bisect import bisect_right
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, model_validator

BASE = Path(__file__).resolve().parent
ROOT = BASE.parents[1]
Id = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]+$")]
Probability = Annotated[float, Field(ge=0, le=1)]
Rect = tuple[float, float, float, float]


def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf8")


class Document(BaseModel):
    model_config = ConfigDict(extra="allow", allow_inf_nan=False)


class Bounds(Document):
    width: float = Field(gt=0)
    depth: float = Field(gt=0)
    ceiling_h: float = Field(gt=0)


class Zone(Document):
    id: str
    name: str
    bounds: Rect
    is_target_area: bool
    subzone_node_id: str | None


class Scene(Document):
    archetype: Literal["pit_hall", "gallery_rooms"]
    floor_color: str
    landmarks: list[dict]
    visual_anchors: list[dict]
    pit_rect: Rect | None = None
    pit_depth_m: float = 0
    rooms: list[dict] = []


class VenuePack(Document):
    schema_version: Literal["tour_sim.venue.v1"]
    venue_id: Id
    name: str
    deployment_id: str
    script_ref: str
    bounds_m: Bounds
    walkable_corridors: list[Rect]
    zones: list[Zone] = Field(min_length=1)
    scene_3d: Scene

    @property
    def script_path(self):
        path = (
            ROOT if self.script_ref.startswith("src/") else BASE / "venues" / self.venue_id
        ) / self.script_ref
        if not path.resolve().is_relative_to(ROOT) or not path.is_file():
            raise ValueError("无效剧本路径")
        return path

    def zone(self, x, y):
        for z in self.zones:
            x0, y0, x1, y1 = z.bounds
            if x0 <= x <= x1 and y0 <= y <= y1:
                return z
        raise ValueError(f"未配置区域 {x},{y}")


class Beacon(Document):
    sn: str = Field(pattern=r"^[0-9]+$")
    x_m: float
    y_m: float
    zone_id: str
    radius_m: float = Field(gt=0)


class Waypoint(Document):
    t_s: int = Field(ge=0)
    x_m: float
    y_m: float
    yaw_deg: float
    pitch_deg: float = Field(ge=-90, le=90)
    gait: str
    crowd_density: Probability
    facing: str
    note: str = ""


class Frame(BaseModel):
    t_s: int = Field(default=0, ge=0)
    jpeg_base64: str
    anchors: list[str] = []
    anchor_labels: list[str] = []
    occlusion: float = Field(default=0, ge=0, le=1)
    blur: float = Field(default=0, ge=0, le=1)
    capture_stable: bool | None = None


class CameraFaults(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    camera_busy: bool = False
    cold_start_ms: Annotated[int, Field(ge=0, le=0)] | Annotated[int, Field(ge=1000, le=3000)] = 0
    silent_drop: bool = False
    upload_slow_ms: int = Field(default=0, ge=0, le=60000)


class V1Faults(CameraFaults):
    unbound_first: bool = False
    gps_stale_replay: bool = False
    dense_beacons: bool = False


class EventSpec(Document):
    t_s: int = Field(ge=0)
    kind: Literal[
        "turn_head",
        "photo_capture",
        "crowd_shuffle",
        "user_question",
        "user_command",
        "network_disconnect",
        "unworn",
        "background",
        "user_stop_tap",
        "tts_failure",
        "tts_subtitle_fallback",
        "packet_drop",
        "cxr_ble_suspend",
        "detour_outside",
        "remaining_time",
        "ambient_bleed",
        "wear_toggle",
        "gps_stale_replay",
        "camera_fault",
        "stray_hall_beacon",
    ]
    duration_s: float = Field(default=1, gt=0)
    # Defer a physical fault until a guide card has enough local audio left.
    min_remaining_s: int = Field(default=0, ge=0)
    reconnect_probe: str = ""  # Optional second command on a fresh connection.
    # A drop arms exactly one subsequent presentation packet of this class.
    packet: Literal["ack", "terminal"] = "ack"
    text: str = ""
    fragment_id: str | None = None
    asr_profile: Literal["clean", "light", "heavy"] | None = None
    photo_tag: Literal["clear", "occluded", "backlit", "motion_blur", "crowd_wall"] | None = None
    tag: str | None = None
    during_startup: bool = False
    with_photo: bool = False
    after_speech_s: int | None = Field(default=None, gt=0)
    yaw_deg: float | None = None
    pitch_deg: float | None = Field(default=None, ge=-90, le=90)
    crowd_density: Probability | None = None


class RouteSpec(Document):
    schema_version: Literal["tour_sim.route.v1"]
    route_id: Id
    venue_id: Id
    title: str
    duration_s: int = Field(gt=0)
    task_profile: dict
    waypoints: list[Waypoint] = Field(min_length=2)
    events: list[EventSpec]
    crowd_agents: list[dict]

    @model_validator(mode="after")
    def timeline(self):
        times = [w.t_s for w in self.waypoints]
        if times != sorted(set(times)) or times[0] != 0 or times[-1] != self.duration_s:
            raise ValueError("路点须从 0 严格递增到行程终点")
        for e in self.events:
            if e.t_s >= self.duration_s or (e.kind in ("user_command", "user_question") and not e.text):
                raise ValueError(f"事件越界或缺原话 {e}")
        return self


HalfSecondTime = Annotated[float, Field(ge=0, multiple_of=.5, strict=True)]


class CaseWaypoint(Waypoint):
    t_s: HalfSecondTime


class CaseEvent(EventSpec):
    t_s: HalfSecondTime


class HalfSecondRoute(RouteSpec):
    waypoints: list[CaseWaypoint] = Field(min_length=2)
    events: list[CaseEvent]


def case_route(plan):
    """Half-second timing is confined to frozen Studio cases. Offline route clocks remain integral."""
    if (str(plan.get("route_id", "")).startswith("case_")
            and isinstance(plan.get("task_profile"), dict) and plan["task_profile"].get("timing") == "half_second"):
        return HalfSecondRoute.model_validate(plan)
    return RouteSpec.model_validate(plan)


class BLE(Document):
    drift_probability: Probability
    dropout_probability: Probability
    scan_seq_enabled: bool
    scan_interval_s: int = Field(ge=1)
    beacon_layout: Literal["venue_default", "dense_future"] = "venue_default"
    physical_rf: bool = False
    float_distance_dedup: bool = False
    dead_beacon_ratio: Probability = 0
    filter_s: int = Field(default=5, ge=1, description="仅 physical_rf 开启时参与 RSSI 滑动平均")
    lockon_probability: Probability = 0
    blackout_probability: Probability = 0


class LLM(Document):
    latency_s: tuple[float, float] = (0, 0)
    failure_probability: Probability = 0
    chunk_chars: int = Field(default=12, ge=1)
    chunk_interval_s: float = Field(default=0, ge=0)
    asr_probability: Probability = 0


class VLM(Document):
    unknown_rate: Probability = 0
    cross_zone_fp_rate: Probability = 0
    backlight_fn_rate: Probability = 0
    malformed_rate: Probability = 0
    entry_card_id: Id | None = None
    entry_anchor: str | None = Field(
        default=None, description="场馆中唯一的可视实体标签，例如将军俑。分区名不能替代单件。"
    )
    entry_hit_rate: Probability = 0
    precision_rate: Probability = 0
    precision_s: int = Field(default=4, ge=1, le=60)
    latency_s: tuple[float, float]
    failure_probability: Probability


class Playback(Document):
    startup_s: tuple[int, int]
    continue_on_disconnect: bool = False


class Motion(Document):
    heartbeat_s: int = Field(ge=1)
    profile: Literal["adult_v46m3"]


class ConditionSpec(Document):
    schema_version: Literal["tour_sim.condition.v1"]
    condition_id: Id
    name: str
    device_profile: Literal["v10_legacy", "v10_motion", "full_motion_ble"]
    apk_version: str
    motion_engine: Motion
    ble: BLE
    llm: LLM = Field(default_factory=LLM)
    vlm: VLM
    playback: Playback
    continuous_crowd: bool = False
    # None preserves the frozen v2 stop candidates used by existing frame packs.
    auto_stop_recognition: bool | None = None
    upload_latency_s: tuple[int, int] = (0, 0)
    attach_ble_loss_s: int = Field(default=0, ge=0)
    seed: int

    @model_validator(mode="after")
    def delays(self):
        legacy = self.device_profile == "v10_legacy"
        if self.apk_version != (
            "v10-legacy-sim" if legacy else "v10-enhanced-sim"
        ) or self.ble.scan_seq_enabled != (self.device_profile == "full_motion_ble"):
            raise ValueError("设备档位、版本和扫描能力不匹配")
        lo, hi = self.upload_latency_s
        if not (0 <= lo <= hi):
            raise ValueError("拍照上传耗时非法")
        if not 0 <= self.llm.latency_s[0] <= self.llm.latency_s[1] <= 60:
            raise ValueError("思考延时范围非法")
        if self.vlm.entry_hit_rate and not (self.vlm.entry_card_id and self.vlm.entry_anchor):
            raise ValueError("单件识别须绑定 C 池卡和取景锚点")
        a, b = self.vlm.latency_s
        c, d = self.playback.startup_s
        if not (1.5 <= a <= b <= 15 and 1 <= c <= d <= 2):
            raise ValueError("模拟耗时超出冻结范围")
        return self


class RunBundle(Document):
    schema_version: Literal["tour_sim.run.v1"]
    run_id: Id
    venue: VenuePack
    route: RouteSpec
    condition: ConditionSpec
    duration_s: int
    audio_timing: bool


def load_beacons(venue_id, layout):
    """Dense is a hypothetical comparison. Never substitute it for a missing real layout."""
    path = BASE / "venues" / TypeAdapter(Id).validate_python(venue_id)
    name = {"venue_default": "beacons.json", "dense_future": "beacons_dense_future.json"}[layout]
    return TypeAdapter(list[Beacon]).validate_json((path / name).read_bytes())


def load(venue_id, route_id, condition_id, *, condition_file=None):
    path = BASE / "venues" / TypeAdapter(Id).validate_python(venue_id)
    venue = VenuePack.model_validate_json((path / "venue.json").read_bytes())
    route_path = Path(route_id)
    if not route_path.is_file():
        route_path = path / "routes" / (TypeAdapter(Id).validate_python(route_id) + ".json")
    route = RouteSpec.model_validate_json(route_path.read_bytes())
    cond_path = (
        Path(condition_file)
        if condition_file is not None
        else BASE / "conditions" / (TypeAdapter(Id).validate_python(condition_id) + ".json")
    )
    condition = ConditionSpec.model_validate_json(cond_path.read_bytes())
    beacons = load_beacons(venue_id, condition.ble.beacon_layout)
    if (
        venue.venue_id != venue_id
        or route.venue_id != venue_id
        or (condition_id is not None and condition.condition_id != condition_id)
    ):
        raise ValueError("场馆、路线或条件标识不符")
    if not beacons or any(b.zone_id not in {z.id for z in venue.zones} for b in beacons):
        raise ValueError("信标未绑定场区")
    for w in route.waypoints:
        venue.zone(w.x_m, w.y_m)
    # A detour describes physical waypoints. A tag alone may never force a cloud state.
    pose = Trajectory(route)
    for e in route.events:
        if e.kind == "detour_outside":
            for t in range(e.t_s, e.t_s + math.ceil(e.duration_s)):
                point = pose(t)
                if t >= route.duration_s or venue.zone(point["x_m"], point["y_m"]).is_target_area:
                    raise ValueError(f"绕行须由实际场外路点覆盖 {t}s")
    return venue, beacons, route, condition


class Trajectory:
    """A segment's speed is integrated from geometry, never from the reported state."""

    def __init__(self, route):
        self.points = route.waypoints
        self.times = [w.t_s for w in self.points]
        self.length = [0.0]
        for a, b in zip(self.points, self.points[1:]):
            self.length.append(self.length[-1] + math.hypot(b.x_m - a.x_m, b.y_m - a.y_m))
        self.events = []
        for e in route.events:
            if e.kind == "turn_head" and e.t_s in self.times:
                b = self.points[self.times.index(e.t_s) + 1]
                if b.t_s == e.t_s + e.duration_s and b.yaw_deg == e.yaw_deg:
                    continue  # already encoded by the continuous trajectory
            if e.kind in ("turn_head", "crowd_shuffle"):
                self.events.append(e)

    def __call__(self, t):
        i = min(len(self.points) - 2, max(0, bisect_right(self.times, t) - 1))
        a, b = self.points[i : i + 2]
        dt = b.t_s - a.t_s
        frac = min(1, max(0, (t - a.t_s) / dt))
        dist = self.length[i + 1] - self.length[i]
        speed = dist / dt
        gait = (
            "STOPPED"
            if speed < 0.01
            else "SLOW_WALK" if speed < 0.8 else "NORMAL_WALK" if speed < 1.45 else "FAST_WALK"
        )
        yaw = a.yaw_deg + ((b.yaw_deg - a.yaw_deg + 180) % 360 - 180) * frac
        pitch = a.pitch_deg + (b.pitch_deg - a.pitch_deg) * frac
        density = a.crowd_density
        for e in self.events:
            if e.t_s <= t < e.t_s + e.duration_s:
                if e.kind == "crowd_shuffle":
                    density = e.crowd_density if e.crowd_density is not None else density
                elif e.yaw_deg is not None:
                    weight = min(1, 2 * (t - e.t_s), 2 * (e.t_s + e.duration_s - t))
                    yaw += weight * ((e.yaw_deg - yaw + 180) % 360 - 180)
                    if e.pitch_deg is not None:
                        pitch += weight * (e.pitch_deg - pitch)
        return dict(
            x_m=a.x_m + (b.x_m - a.x_m) * frac,
            y_m=a.y_m + (b.y_m - a.y_m) * frac,
            yaw_deg=yaw % 360,
            pitch_deg=pitch,
            motion=gait,
            true_speed_mps=speed,
            true_distance_m=self.length[i] + dist * frac,
            crowd_density=density,
            facing=a.facing,
            note=a.note,
            gait=a.gait,
        )
