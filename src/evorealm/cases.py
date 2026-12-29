"""Immutable Studio inputs. Loading or replaying an existing case never runs Node."""
import hashlib
import json
from pathlib import Path
import platform
import re
import tempfile

import pydantic

from .photo_pack import DEFAULT_ROOT, PhotoPackError, load_photo_pack
from .scenario import PIT, WEB, Problem, build, geometry, normalize, parse
from .schemas import case_route

ROOT = DEFAULT_ROOT.parent
HASH = re.compile("[0-9a-f]{64}")


def canonical(value):
    def clean(x):
        if isinstance(x, dict):
            return {k: clean(v) for k, v in x.items()}
        if isinstance(x, list):
            return list(map(clean, x))
        return int(x) if isinstance(x, float) and x.is_integer() else x
    return json.dumps(clean(value), ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def checked_pack(obj, root):
    if obj.env.photo_pack is None:
        if any(getattr(e, "photo_tag", None) for e in obj.events):
            raise Problem("E_ASSET", "指定照片标签须先选择同馆照片集", "/env/photo_pack")
        return None
    try:
        return load_photo_pack(root / "photo_packs", obj.env.photo_pack, {"pit1": PIT / "venue.json"}, "pit1")
    except (PhotoPackError, OSError) as exc:
        raise Problem("E_ASSET", "同馆照片集缺失或未通过校验", "/env/photo_pack") from exc


def manifest(obj, route, pack):
    env = dict(obj.env.model_dump(), scene_version="pit1_s25", seed=obj.seed, head_seed=obj.seed,
               crowd_seed=obj.seed ^ 0x43525744, density=None, commandless_start=obj.commandless,
               allow_software=False, fov=58, bob=True)
    ref = dict(pack_id=pack.pack_id, pack_sha256=pack.pack_sha256) if pack else None
    return dict(schema_version="tour_sim.case_manifest.v1", intent=normalize(obj), env=env, photo_pack=ref,
                route=dict(file="route.json", planned_route_sha256=digest(route)))


def compile_case(raw, root=ROOT):
    obj = parse(raw)
    pack = checked_pack(obj, root)
    route, warnings = build(obj)
    route["route_id"] = "case_"+digest(route)
    case_route(route)
    zones = geometry(route, obj.env.model_dump())
    for zone, tag in zones:
        if tag and not any(p["zone_id"] == zone and tag in p["tags"] for p in pack.photos):
            raise Problem("E_ASSET", "照片标签没有同区素材", "/env/photo_pack")
    doc = manifest(obj, route, pack)
    if doc["photo_pack"] and obj.env.lighting != "normal":
        warnings.append("实拍图替换 3D 抓拍时不受展馆光照影响")
    return dict(ok=True, case_sha256=digest(doc), route=route, case_manifest=doc, warnings=warnings)


def runtime_versions():
    # Current playback/runtime sources only. Never attribute these to a past compilation.
    versions = dict(python=platform.python_version(), pydantic=pydantic.__version__)
    for name, path in (("points", PIT / "scenario_points.json"), ("studio_runtime", WEB / "app.js"),
                       ("geometry", WEB / "collision.js"), ("render", WEB / "renderer.js"),
                       ("audio", WEB / "acoustics.js")):
        try:
            versions[name] = hashlib.sha256(path.read_bytes()).hexdigest()
        except OSError:
            versions[name] = "unknown"
    return versions


def safe(path):
    if path.is_symlink():
        raise Problem("E_IO", "案例路径禁止软链")
    return path


def read_case(root, key):
    if not isinstance(key, str) or not HASH.fullmatch(key):
        raise Problem("E_SCHEMA", "案例摘要无效")
    directory = safe(safe(safe(root) / "sim_cases") / key)
    def fetch(name):
        path = safe(directory / name)
        if not path.is_file():
            raise Problem("E_IO", "冻结文件缺失")
        data = path.read_bytes()
        value = json.loads(data)
        if canonical(value) != data:
            raise Problem("E_IO", "冻结文件字节已改变")
        return value
    try:
        doc, route = fetch("case_manifest.json"), fetch("route.json")
        if digest(doc) != key or digest(route) != doc["route"]["planned_route_sha256"]:
            raise Problem("E_IO", "清单或路线摘要不符")
        case_route(route)
        body = route.copy()
        obj = parse(doc["intent"])
        if body.pop("route_id") != "case_"+digest(body) or doc != manifest(obj, route, checked_pack(obj, root)):
            raise Problem("E_IO", "冻结输入已改变")
        return dict(case_sha256=key, route=route, env=doc["env"], photo_pack=doc["photo_pack"],
                    planned_route_sha256=doc["route"]["planned_route_sha256"])
    except Problem:
        raise
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError) as exc:
        raise Problem("E_IO", "冻结案例损坏") from exc


def publish(result, root=ROOT):
    parent = safe(safe(root) / "sim_cases")
    parent.mkdir(parents=True, exist_ok=True)
    target = safe(parent / result["case_sha256"])
    files = {name+".json": canonical(result[name]) for name in ("route", "case_manifest")}
    if not target.exists():
        with tempfile.TemporaryDirectory(dir=parent) as tmp:
            for name, data in files.items():
                path = Path(tmp) / name
                path.write_bytes(data)
                if path.read_bytes() != data:
                    raise Problem("E_IO", "临时文件回读失败")
            try:
                Path(tmp).rename(target)
            except OSError:
                if not target.exists():
                    raise
    if (not safe(target).is_dir() or {p.name for p in target.iterdir() if not p.name.startswith(".")} != files.keys()
            or any(not safe(target / name).is_file() or (target / name).read_bytes() != data
                   for name, data in files.items())):
        raise Problem("E_IO", "同名案例冲突，保留原件")


def catalog(root):
    parent = safe(safe(root) / "sim_cases")
    rows = []
    if not parent.exists():
        return rows
    for d in parent.iterdir():
        if not HASH.fullmatch(d.name) or d.is_symlink() or not d.is_dir():
            continue
        row = dict(case_sha256=d.name, short_code=d.name[:10], venue_id="pit1", mtime=d.stat().st_mtime,
                   title="不可用", route_id=None, duration_s=None, ready=False, reason="", latest=False, diff="")
        try:
            case = read_case(root, d.name)
            route = case["route"]
            row.update(ready=True, route_id=route["route_id"], duration_s=route["duration_s"],
                       title=route["title"], inputs=dict(case["env"], route=route["route_id"], pack=case["photo_pack"]))
        except Problem as exc:
            row["reason"] = str(exc)
        rows.append(row)
    rows.sort(key=lambda r: (-r["mtime"], r["case_sha256"]))
    older = {}
    for row in reversed(rows):
        if not row["ready"]:
            continue
        inputs = row.pop("inputs")
        if prev := older.get(row["title"]):
            prev[0]["latest"] = False
            row["diff"] = "、".join(k for k in (inputs | prev[1]) if inputs.get(k) != prev[1].get(k)) or "仅意图变化"
        row["latest"] = True
        older[row["title"]] = (row, inputs)
    return rows
