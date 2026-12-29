"""Local EvoRealm catalog, route authoring, and virtual camera endpoints."""

from __future__ import annotations

from contextlib import asynccontextmanager
import base64
import binascii
import json
import os
import re
import shutil
from email.parser import BytesParser
from email.policy import default
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated, Literal
from uuid import uuid4

from evorealm import cases
from evorealm.photo_pack import ID, PhotoPackError, scan_photo_packs, validate_jpeg
from evorealm.schemas import EventSpec as Event, Frame

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.middleware.trustedhost import TrustedHostMiddleware

STUDIO = Path(__file__).resolve().parent
_CANDIDATE_ROOT = STUDIO.parents[2]
ROOT = (
    Path(os.environ["EVOREALM_HOME"]).expanduser().resolve()
    if os.environ.get("EVOREALM_HOME", "").strip()
    else (_CANDIDATE_ROOT if (_CANDIDATE_ROOT / "pyproject.toml").is_file() else Path.cwd())
)
FIXTURES = STUDIO / "fixtures"


class Spec(BaseModel):
    model_config = ConfigDict(extra="allow", allow_inf_nan=False)


class Point(Spec):
    t_s: int = Field(ge=0)
    x_m: float  # save_route validates against the venue, including west of the origin.
    y_m: float = Field(ge=0)
    yaw_deg: float
    pitch_deg: float = Field(ge=-90, le=90)
    gait: Literal["STOPPED", "SLOW", "NORMAL", "FAST", "SLOW_WALK", "NORMAL_WALK", "FAST_WALK"]
    crowd_density: float = Field(ge=0, le=1)
    facing: str
    note: str = ""


class CrowdAgent(Spec):
    id: str
    t_s: int = Field(ge=0)
    duration_s: float = Field(gt=0)
    radius_m: float = Field(gt=0)
    x_m: float
    y_m: float


DeviceProfile = Literal["full_motion_ble", "v10_motion", "v10_legacy"]


class WalkStart(BaseModel):
    venue_id: str = Field(pattern=ID)
    route_id: str = Field(pattern=ID)
    condition_id: str = Field(pattern=ID)
    device_profile: DeviceProfile | None = None
    route_spec: dict | None = None
    start_pose: dict | None = None
    auto_start_command: bool | None = None


class WalkStep(BaseModel):
    session_id: str
    t_s: int | None = None
    waypoints: tuple[dict, dict]
    events: list[dict] = []
    frame: Frame | None = None


class WalkStop(BaseModel):
    session_id: str
    save_bundle: bool
    title: str | None = None


class Execution(BaseModel):
    venue_id: str = Field(pattern=ID)
    route_id: str = Field(pattern=ID)
    condition_id: str = Field(pattern=ID)
    frame_pack_dir: str | None = None
    start_command: str | None = None
    audio_preset: Literal["opening", "qa_visual", "finale"] | None = None
    with_audio: bool = False
    crowd_density: float | None = Field(default=None, ge=0, le=1)
    device_profile: DeviceProfile | None = None
    drift_probability: float | None = Field(default=None, ge=0, le=1)
    latency_s: float | None = Field(default=None, ge=1.5, le=15)
    startup_s: int | None = Field(default=None, ge=1, le=2)


class Route(Spec):
    schema_version: Literal["tour_sim.route.v1"]
    route_id: str = Field(pattern=ID)
    venue_id: str = Field(pattern=ID)
    title: str = Field(min_length=1)
    duration_s: int = Field(gt=0)
    task_profile: dict
    waypoints: list[Point] = Field(min_length=2)
    events: list[Event]
    crowd_agents: list[CrowdAgent]

    @model_validator(mode="after")
    def chronology(self):
        times = [p.t_s for p in self.waypoints]
        if times[0] != 0 or times[-1] != self.duration_s or times != sorted(set(times)):
            raise ValueError("航点须从零秒起递增，且终点须等于路线时长")
        if any(
            e.t_s >= self.duration_s or (e.kind in ("user_question", "user_command") and not e.text.strip())
            for e in self.events
        ):
            raise ValueError("事件超出行程或缺少原话")
        return self


def read(path: Path, fallback=None):
    if not path.is_file():
        return fallback
    try:
        with path.open(encoding="utf-8") as f:
            if path.suffix == ".jsonl":
                return [json.loads(line) for line in f if line.strip()]
            return json.load(f)
    except (UnicodeError, ValueError) as exc:
        raise HTTPException(422, f"{path.name} 格式错误") from exc


def write(path: Path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def catalog(folder: Path, pattern: str, key: str):
    result = {}
    for path in sorted(folder.glob(pattern)):
        if not path.is_file() or not path.resolve().is_relative_to(folder.resolve()):
            continue
        obj = read(path)
        if isinstance(obj, dict) and re.fullmatch(ID, str(obj.get(key, ""))):
            result[obj[key]] = path
    return result


def lookup(mapping, key):
    if key not in mapping:
        raise HTTPException(404, "找不到所选记录")
    return mapping[key]


def subdir(root, name):
    if not re.fullmatch(ID, name) or (root / name).is_symlink():
        raise HTTPException(400, "目录标识无效")
    return root / name


def jpeg_bytes(data):
    try:
        payload = base64.b64decode(data.split(",", 1)[-1], validate=True)
    except (ValueError, AttributeError, binascii.Error) as exc:
        raise HTTPException(422, "无效 Base64") from exc
    try:
        return validate_jpeg(payload)
    except PhotoPackError as exc:
        raise HTTPException(422, str(exc)) from exc


def verify_browser_same_origin(request: Request) -> None:
    """Block cross-site browser POSTs while keeping direct local CLI/test clients working."""
    if (request.headers.get("sec-fetch-site") or "").lower() == "cross-site":
        raise HTTPException(403, "拒绝跨站浏览器请求")
    origins = request.headers.getlist("origin")
    if not origins:
        return
    host = request.headers.get("host", "")
    expected = f"http://{host}"
    if origins != [expected] or not re.fullmatch(
        r"http://(?:127\.0\.0\.1|localhost|testserver)(?::[0-9]{1,5})?", expected
    ):
        raise HTTPException(403, "需要本机同源操作")


async def unpack(request: Request):
    mime = (request.headers.get("content-type") or "").lower()
    if not (mime.startswith("multipart/form-data") or mime.startswith("application/json")):
        raise HTTPException(415, "仅支持 multipart/form-data 或 application/json 帧包")
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > 64 * 1024**2:
            raise HTTPException(413, "帧包超过 64 MB")
    try:
        if mime.startswith("multipart/form-data"):
            msg = BytesParser(policy=default).parsebytes(
                b"Content-Type: " + request.headers.get("content-type", "").encode() + b"\r\n\r\n" + body
            )
            parts = list(msg.iter_parts())
            meta = next(
                (
                    json.loads(p.get_payload(decode=True))
                    for p in parts
                    if p.get_param("name", header="content-disposition") == "index"
                ),
                {},
            )
            images = [
                base64.b64encode(p.get_payload(decode=True)).decode() for p in parts if p.get_filename()
            ]
            rows = meta.get("frames", [{"t_s": i} for i in range(len(images))])
            return [dict(row, jpeg_base64=data) for row, data in zip(rows, images, strict=True)]
        return json.loads(body)["frames"]
    except (TypeError, ValueError, AttributeError, KeyError) as exc:
        raise HTTPException(422, "无法读取帧包") from exc


class StudioFiles(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        if path in ("", ".", "/") or path.endswith((".html", ".js", ".css")):
            response.headers["Cache-Control"] = "no-store"
        return response


def create_app(root: Path = ROOT, artifacts: Path | None = None, *, offline=False):
    @asynccontextmanager
    async def lifespan(app):
        if not offline:
            await app.state.batch.recover()
        try:
            yield
        finally:
            if not offline:
                await app.state.batch.shutdown()

    app = FastAPI(docs_url=None, redoc_url=None, lifespan=lifespan)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])
    source = (root / "src/evorealm") if (offline or (root / "src/evorealm/venues").is_dir()) else STUDIO.parent
    output = artifacts or root / "artifacts"
    custom = output / "sim_custom_routes"
    packs = output / "sim_frame_packs"
    runs = output / "sim_runs"
    recordings = runs if artifacts else root / "logs/evorealm-studio/sim_runs"
    app.state.studio_boot_id = uuid4().hex

    @app.get("/api/studio/cases")
    def list_cases(response: Response, venue_id: str = "pit1"):
        if venue_id != "pit1":
            raise HTTPException(400, "冻结案例仅支持一号坑")
        response.headers["Cache-Control"] = "no-store"
        return dict(studio_boot_id=app.state.studio_boot_id, items=cases.catalog(recordings.parent))

    @app.get("/api/studio/cases/{key}")
    def get_case(key: str, response: Response, studio_boot_id: str | None = None):
        response.headers["Cache-Control"] = "no-store"
        if studio_boot_id is not None and studio_boot_id != app.state.studio_boot_id:
            raise HTTPException(409, "Studio 已重启，请刷新页面后重选")
        if not cases.HASH.fullmatch(key):
            raise HTTPException(400, "案例摘要无效")
        if not (recordings.parent / "sim_cases" / key).exists():
            raise HTTPException(404, "案例不存在")
        try:
            return dict(studio_boot_id=app.state.studio_boot_id, **cases.read_case(recordings.parent, key))
        except cases.Problem as exc:
            raise HTTPException(422 if exc.data["code"] == "E_SCHEMA" else 409, str(exc)) from exc

    def venues():
        return catalog(FIXTURES, "venues/*/venue.json", "venue_id") | catalog(
            source, "venues/*/venue.json", "venue_id"
        )

    def conditions():
        return catalog(FIXTURES, "conditions/*.json", "condition_id") | catalog(
            source, "conditions/*.json", "condition_id"
        )

    def routes():
        return (
            catalog(FIXTURES, "venues/*/routes/*.json", "route_id")
            | catalog(source, "venues/*/routes/*.json", "route_id")
            | catalog(custom, "*.json", "route_id")
        )

    def bundles():
        return {
            p.parent.name: p.parent
            for folder in (FIXTURES / "runs", runs, runs / "final", runs / "sealed", recordings)
            if not folder.is_symlink()
            for p in sorted(folder.glob("*/manifest.json"))
            if p.resolve().is_relative_to(folder.resolve()) and re.fullmatch(ID, p.parent.name)
        }

    if not offline:
        from .batch import install_batch
        from .live_real import install

        install(app, recordings, venues, jpeg_bytes)
        install_batch(app, recordings.parent, routes, venues)

    def offline_post(path):
        return app.post(path) if offline else lambda fn: fn

    @app.get("/api/studio/photo-packs")
    def photo_packs(venue_id: str | None = None):
        return scan_photo_packs(recordings.parent / "photo_packs", venues(), venue_id)

    @app.get("/api/studio/runtime-defaults")
    def runtime_defaults(response: Response):
        response.headers["Cache-Control"] = "no-store"
        agent_ws = os.environ.get("EVOREALM_AGENT_WS", "").strip()
        lang = os.environ.get("EVOREALM_LANG", "").strip().lower()
        return {
            "default_target": "custom_ws" if agent_ws else "demo",
            "default_agent_ws": agent_ws,
            "default_lang": lang if lang in ("en", "zh") else "",
        }

    @app.get("/api/studio/local-frames/{key}")
    def local_frame(key: str):
        from evorealm.oss_uploader import get_local_frame

        raw = get_local_frame(key)
        if not raw:
            raise HTTPException(404, "Frame not found or expired")
        return Response(content=raw, media_type="image/jpeg", headers={"Cache-Control": "no-store"})

    @app.get("/api/venues")
    def list_venues(response: Response, with_beacons: bool = False):
        if not offline:
            response.headers["X-Studio-Batch"] = "1"
            response.headers["X-Studio-Boot"] = app.state.studio_boot_id
            response.headers["Cache-Control"] = "no-store"
        sites = []
        for path in venues().values():
            site = read(path)
            if with_beacons:
                site["beacons"] = read(path.with_name("beacons.json"), [])
            sites.append(site)
        return sites

    @app.get("/api/venues/{venue_id}")
    def venue(venue_id: str):
        return read(lookup(venues(), venue_id))

    @app.get("/api/conditions")
    def list_conditions():
        return [read(path) for path in conditions().values()]

    @app.get("/api/routes")
    def list_routes():
        return [read(path) for path in routes().values()]

    def apply_profile(condition, profile):
        preset = condition["condition_id"]
        if profile:
            condition["device_profile"] = profile
            condition["ble"]["scan_seq_enabled"] = profile == "full_motion_ble"
            condition["apk_version"] = "v10-legacy-sim" if profile == "v10_legacy" else "v10-enhanced-sim"
            # The engine groups results by condition_id. Keep the original
            # noise preset separately when crossing the legacy boundary.
            legacy = profile == "v10_legacy"
            if legacy != (preset in ("v10_legacy", "v10_legacy_rf")):
                condition["source_condition_id"] = preset
                condition["condition_id"] = "v10_legacy" if legacy else "realistic"

    def apply_density(spec, density):
        if density is not None:
            for point in spec["waypoints"]:
                point["crowd_density"] = density
            for event in spec["events"]:
                if event["kind"] == "crowd_shuffle":
                    event["crowd_density"] = density

    def stop_times(spec, condition):
        from evorealm.motion_mirror import MotionMirror, StopCamera, derived_seed
        from evorealm.schemas import RouteSpec, Trajectory

        trajectory = Trajectory(RouteSpec.model_validate(spec))
        seed = derived_seed(condition["seed"], spec["route_id"], condition["condition_id"])
        mirror, camera = MotionMirror(int(seed, 16)), StopCamera()
        if condition.get("auto_stop_recognition"):
            # Provide every stable stop second, including possible post-playback retries.
            # Only the running engine can decide which captures are actually consumed.
            stops = {
                t
                for t in range(spec["duration_s"])
                if (state := mirror.second(t, trajectory)[1])["trusted_state"] == "STOPPED"
                and not state["movement_evidence"]
            }
            vlm = condition["vlm"]
            if vlm.get("precision_rate"):
                # An upload can request an automatic retake after motion resumes.
                starts = stops | {e["t_s"] for e in spec["events"] if e.get("with_photo")}
                lo, hi = condition.get("upload_latency_s", (0, 0))
                wait = vlm.get("precision_s", 4)
                stops.update(
                    t + wait + delay
                    for t in starts
                    for delay in range(max(1, lo), hi + 2)
                    if t + wait + delay < spec["duration_s"]
                )
            return sorted(stops)
        if (
            condition.get("auto_stop_recognition") is False
            or condition["device_profile"] == "full_motion_ble"
        ):
            return []
        return [t for t in range(spec["duration_s"]) if camera.due(t, *mirror.second(t, trajectory))]

    @app.get("/api/routes/{route_id}")
    def route(
        route_id: str,
        stop_candidates: str | None = None,
        crowd_density: Annotated[float | None, Query(ge=0, le=1)] = None,
        device_profile: DeviceProfile | None = None,
    ):
        spec = read(lookup(routes(), route_id))
        if stop_candidates and (source / "motion_mirror.py").is_file():
            condition = read(lookup(conditions(), stop_candidates))
            apply_profile(condition, device_profile)
            apply_density(spec, crowd_density)
            spec["stop_candidates"] = stop_times(spec, condition)
        return spec

    @app.post("/api/routes")
    def save_route(spec: Route, request: Request):
        verify_browser_same_origin(request)
        site = venue(spec.venue_id)
        areas = [z["bounds"] for z in site["zones"]] + site["walkable_corridors"]
        if not spec.title.strip():
            raise HTTPException(422, "路线名称不能为空")
        if any(not any(l <= p.x_m <= r and n <= p.y_m <= s for l, n, r, s in areas) for p in spec.waypoints):
            raise HTTPException(422, "航点超出场地")
        target = custom / f"{spec.route_id}.json"
        if routes().get(spec.route_id, target) != target or target.is_symlink():
            raise HTTPException(409, "请另取自定义路线名")
        custom.mkdir(parents=True, exist_ok=True)
        data = spec.model_dump(exclude_unset=True)
        with TemporaryDirectory(dir=custom) as folder:
            tmp = Path(folder) / target.name
            write(tmp, data)
            tmp.replace(target)
        return data

    @app.get("/api/runs")
    def list_runs():
        items = []
        for key, path in bundles().items():
            try:
                manifest = read(path / "manifest.json")
                if not isinstance(manifest, dict):
                    continue
                items.append(
                    dict(
                        manifest,
                        run_id=key,
                        modified_at=(path / "manifest.json").stat().st_mtime,
                        has_trace=(path / "trace.jsonl").is_file()
                        and (path / "trace.jsonl").stat().st_size > 0,
                    )
                )
            except (HTTPException, OSError):
                # A partially written bundle must not hide completed runs.
                continue
        return sorted(items, key=lambda item: item["modified_at"], reverse=True)

    @app.get("/api/runs/{run_id}")
    def run(run_id: str):
        path = lookup(bundles(), run_id)
        summary = read(path / "summary.json", {})
        return dict(
            run_id=run_id,
            manifest=read(path / "manifest.json"),
            summary=summary,
            trace=read(path / "trace.jsonl", []),
            wire=read(path / ("wire_real.jsonl" if (path / "wire_real.jsonl").exists() else "wire.jsonl")),
            decisions=read(path / "decisions.jsonl"),
            visual_calls=read(path / "visual_calls.json"),
            model_calls=read(path / "model_calls.json"),
            slow_results=read(path / "slow_results.json"),
            control_attempts=read(path / "control_attempts.json"),
            motion_telemetry=read(path / "motion_telemetry.jsonl", []),
            frames_index=read(path / "frames/index.json", []),
            audio_slices=summary.get("audio_slices") or read(path / "audio/index.json", []),
        )

    def media(run_id, folder, filename, extensions):
        bundle = lookup(bundles(), run_id)
        parent = bundle / folder
        if folder == "audio" and not (parent / filename).is_file():
            slices = read(bundle / "summary.json", {}).get("audio_slices", [])
            if any(s.get("path") == filename for s in slices):
                parent = bundle
        file = parent / filename
        if (
            not re.fullmatch(r"[\w-][\w.-]*", filename)
            or file.suffix.lower() not in extensions
            or parent.is_symlink()
            or file.is_symlink()
            or not file.is_file()
        ):
            raise HTTPException(404, "找不到媒体文件")
        return FileResponse(file)

    @app.get("/api/runs/{run_id}/frames/{filename}")
    def frame(run_id: str, filename: str):
        return media(run_id, "frames", filename, {".jpg", ".jpeg", ".png"})

    @app.get("/api/runs/{run_id}/audio/{filename}")
    def audio(run_id: str, filename: str):
        return media(run_id, "audio", filename, {".wav", ".mp3", ".m4a", ".ogg", ".aac", ".mp4"})

    @app.post("/api/virtual-camera/upload")
    async def upload(request: Request):
        verify_browser_same_origin(request)
        frames = await unpack(request)
        if not isinstance(frames, list) or not frames:
            raise HTTPException(422, "需要至少一帧")
        target = packs / uuid4().hex
        packs.mkdir(parents=True, exist_ok=True)
        index = []
        with TemporaryDirectory(dir=packs) as folder:
            counts = {}
            for i, raw in enumerate(frames):
                try:
                    row = Frame.model_validate(raw)
                except ValueError as exc:
                    raise HTTPException(422, f"第 {i+1} 帧字段有误") from exc
                counts[row.t_s] = counts.get(row.t_s, 0) + 1
                filename = f"frame_{i:05d}.jpg"
                (Path(folder) / filename).write_bytes(jpeg_bytes(row.jpeg_base64))
                index.append(
                    dict(row.model_dump(exclude={"jpeg_base64"}), seq=counts[row.t_s], frame_path=filename)
                )
            write(Path(folder) / "index.json", index)
            Path(folder).rename(target)
        existing_packs = sorted(
            (p for p in packs.iterdir() if p.is_dir() and not p.is_symlink()),
            key=lambda p: p.stat().st_mtime,
        )
        for stale in existing_packs[:-32]:
            shutil.rmtree(stale, ignore_errors=True)
        return dict(pack_id=target.name, frame_pack_dir=str(target), frames=index)

    app.mount("/", StudioFiles(directory=STUDIO / "web", html=True))
    return app


app = create_app()
