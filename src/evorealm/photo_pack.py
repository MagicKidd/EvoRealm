"""Local, consent-declared venue photos. No decoding or pixel conversion."""

from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re

def _resolve_root() -> Path:
    env_home = os.environ.get("EVOREALM_HOME", "").strip()
    if env_home:
        return Path(env_home).expanduser().resolve()
    candidate = Path(__file__).resolve().parents[2]
    return candidate if (candidate / "pyproject.toml").is_file() else Path.cwd()


ID = r"^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,95}$"
DEFAULT_ROOT = _resolve_root() / "logs/evorealm-studio/photo_packs"
TAGS = {"clear", "occluded", "backlit", "motion_blur", "crowd_wall"}
MAX_BYTES = 3_000_000
SCAN_END = re.compile(rb"\xff[^\x00\xd0-\xd7\xff]")
JPEG_ERROR = "需要 480×270 或 720×720 JPEG"


class PhotoPackError(ValueError):
    pass


def _segments(raw):
    """Yield marker spans, skipping stuffed bytes and restart codes within each scan."""
    if not raw.startswith(b"\xff\xd8"):
        raise PhotoPackError(JPEG_ERROR)
    pos = 2
    while pos + 1 < len(raw) and raw[pos] == 0xff:
        while pos + 1 < len(raw) and raw[pos + 1] == 0xff:
            pos += 1
        if pos + 1 >= len(raw):
            break
        marker = raw[pos+1]
        if marker == 0xd9 and pos + 2 == len(raw):
            return
        if marker < 0xc0 or 0xd0 <= marker <= 0xd9:
            break
        size = int.from_bytes(raw[pos+2:pos+4], "big")
        end = pos + 2 + size
        if size < 2 or end > len(raw):
            break
        yield marker, pos, end
        if marker == 0xda:
            match = SCAN_END.search(raw, end)
            if not match or match.start() == end:
                break
            pos = match.start()
        else:
            pos = end
    raise PhotoPackError(JPEG_ERROR)


def validate_jpeg(raw: bytes) -> bytes:
    frame = scan = False
    for marker, start, end in _segments(raw):
        if marker in (0xc0, 0xc1, 0xc2):
            if frame or end-start < 11 or raw[start+5:start+9] not in (b"\x01\x0e\x01\xe0", b"\x02\xd0\x02\xd0"):
                raise PhotoPackError(JPEG_ERROR)
            frame = True
        elif marker == 0xda:
            if not frame or end-start < 10:
                raise PhotoPackError(JPEG_ERROR)
            scan = True
    if not scan:
        raise PhotoPackError(JPEG_ERROR)
    return raw


def _check_orientation(payload):
    if not payload.startswith(b"Exif\0\0"):
        return
    # TIFF IFD0 offsets are relative to the TIFF header, not to APP1.
    tiff = payload[6:]
    order = {b"II": "little", b"MM": "big"}.get(tiff[:2])
    if not order or len(tiff) < 8 or int.from_bytes(tiff[2:4], order) != 42:
        return
    start = int.from_bytes(tiff[4:8], order)
    if start < 8 or start + 2 > len(tiff):
        raise PhotoPackError("照片 EXIF 目录不完整")
    count = int.from_bytes(tiff[start:start+2], order)
    for pos in range(start + 2, start + 2 + count * 12, 12):
        if pos + 12 > len(tiff):
            raise PhotoPackError("照片 EXIF 目录不完整")
        if int.from_bytes(tiff[pos:pos+2], order) == 0x0112:
            if int.from_bytes(tiff[pos+8:pos+10], order) != 1:
                raise PhotoPackError("照片含 EXIF 旋转方向，请先转正再缩放，避免去元数据后画面倒置或横躺")


def strip_jpeg_metadata(raw: bytes) -> bytes:
    parts, keep = [], 0
    for marker, start, end in _segments(raw):
        if marker == 0xe1:
            _check_orientation(raw[start+4:end])
        if 0xe1 <= marker <= 0xef:
            parts.append(raw[keep:start])
            keep = end
    parts.append(raw[keep:])
    return b"".join(parts)


@dataclass(frozen=True)
class PhotoPack:
    directory: Path
    pack_id: str
    venue_id: str
    consent: str
    pack_sha256: str
    photos: tuple[dict, ...]

    def identity(self):
        return dict(pack_id=self.pack_id, pack_sha256=self.pack_sha256, consent=self.consent)


def _read(directory, name, limit=None):
    if not isinstance(name, str) or not name or name != Path(name).name or "\\" in name or "\0" in name:
        raise PhotoPackError("仅允许照片集目录下的直接子文件名")
    path = directory / name
    try:
        if directory.is_symlink() or path.is_symlink() or not path.resolve().is_relative_to(directory.resolve()):
            raise PhotoPackError("照片集不允许符号链接或越界路径")
        if not path.is_file():
            raise PhotoPackError("缺少清单或照片文件")
        with open(path, "rb", opener=lambda p, flags: os.open(p, flags | os.O_NOFOLLOW)) as f:
            data = f.read(limit + 1 if limit else -1)
    except (OSError, RuntimeError) as exc:
        raise PhotoPackError("照片集文件读取失败") from exc
    if limit and len(data) > limit:
        raise PhotoPackError("单张照片不能超过 3 MB")
    return data


def _image(directory, entry):
    raw = _read(directory, entry["file"], MAX_BYTES)
    if hashlib.sha256(raw).hexdigest() != entry.get("sha256"):
        raise PhotoPackError("照片 SHA-256 与原文件不符")
    return validate_jpeg(strip_jpeg_metadata(raw))


def load_photo_pack(root, pack_id, venues, venue_id=None):
    if not isinstance(pack_id, str) or not re.fullmatch(ID, pack_id):
        raise PhotoPackError("照片集名称无效")
    directory = Path(root) / pack_id
    if Path(root).is_symlink() or directory.is_symlink():
        raise PhotoPackError("照片集目录不允许符号链接")
    return _validate_pack(directory, venues, venue_id, *_manifest(directory))


def _manifest(directory):
    raw = _read(directory, "pack.json")
    try:
        doc = json.loads(raw)
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise PhotoPackError("pack.json 格式无效") from exc
    if not isinstance(doc, dict) or doc.get("schema_version") != "tour_sim.photo_pack.v1" or doc.get("pack_id") != directory.name:
        raise PhotoPackError("照片集版本或目录名称与清单不匹配")
    return raw, doc


def _validate_pack(directory, venues, venue_id, raw, doc):
    consent = doc.get("consent")
    if consent not in ("no_people", "faces_blurred"):
        raise PhotoPackError("须声明 consent 为 no_people（无人）或 faces_blurred（人脸已打码）")
    site = doc.get("venue_id")
    if not isinstance(site, str) or site not in venues or (venue_id is not None and site != venue_id):
        raise PhotoPackError("照片集与场馆不匹配")
    venue = venues[site]
    if not isinstance(venue, dict):
        try:
            venue = json.loads(Path(venue).read_bytes())
        except (OSError, ValueError) as exc:
            raise PhotoPackError("场馆配置读取失败") from exc
    zones = {z["id"] for z in venue["zones"]}
    photos = doc.get("photos")
    if not isinstance(photos, list) or not 1 <= len(photos) <= 500:
        raise PhotoPackError("每个照片集须有 1 至 500 张照片")
    ids = set()
    for entry in photos:
        if not isinstance(entry, dict):
            raise PhotoPackError("照片条目无效")
        fid, name, tags = entry.get("photo_id"), entry.get("file"), entry.get("tags")
        if not isinstance(fid, str) or not fid.strip() or fid in ids:
            raise PhotoPackError("照片编号缺失或重复")
        ids.add(fid)
        if not isinstance(name, str) or Path(name).suffix.lower() not in (".jpg", ".jpeg"):
            raise PhotoPackError("仅支持 .jpg 或 .jpeg 照片")
        if not isinstance(tags, list) or any(not isinstance(tag, str) or tag not in TAGS for tag in tags):
            raise PhotoPackError("照片标签无效")
        if not isinstance(entry.get("zone_id"), str) or entry["zone_id"] not in zones:
            raise PhotoPackError("照片展区不属于当前场馆")
        _image(directory, entry)
    return PhotoPack(directory, directory.name, site, consent, hashlib.sha256(raw).hexdigest(), tuple(photos))


# Cache only catalog summaries. Opening a session and selecting a frame always
# revalidate the actual files, even if a timestamp was restored.
_catalog = {}


def _stamp(path):
    st = path.lstat()
    return path.name, st.st_mtime_ns, st.st_size, st.st_ctime_ns, st.st_mode


def _venue_stamp(venue):
    if isinstance(venue, dict):
        return tuple(z["id"] for z in venue["zones"])
    return venue, _stamp(Path(venue))


def scan_photo_packs(root, venues, venue_id=None):
    result = dict(packs=[], invalid=[])
    root = Path(root).absolute()
    if not root.is_dir() or root.is_symlink():
        return result
    for directory in sorted(root.iterdir()):
        if not directory.is_symlink() and not directory.is_dir():
            continue
        try:
            if directory.is_symlink():
                raise PhotoPackError("照片集目录不允许符号链接")
            if not re.fullmatch(ID, directory.name):
                raise PhotoPackError("照片集名称无效")
            files = tuple(sorted(_stamp(path) for path in directory.iterdir()))
            previous, summary = _catalog.get(directory, (None, None))
            if previous and previous[0] == files and summary["venue_id"] in venues:
                site = summary["venue_id"]
                if previous[1] == _venue_stamp(venues[site]):
                    if venue_id is None or venue_id == site:
                        result["packs"].append(summary)
                    continue
            raw, doc = _manifest(directory)
            site = doc.get("venue_id")
            if isinstance(site, str) and site in venues and venue_id is not None and site != venue_id:
                continue
            pack = _validate_pack(directory, venues, venue_id, raw, doc)
            summary = dict(**pack.identity(), venue_id=site, count=len(pack.photos),
                           zones=sorted({p["zone_id"] for p in pack.photos}),
                           tags=sorted({t for p in pack.photos for t in p["tags"]}))
            if len(_catalog) >= 64:
                _catalog.clear()
            _catalog[directory] = (files, _venue_stamp(venues[site])), summary
            result["packs"].append(summary)
        except (PhotoPackError, OSError) as exc:
            reason = str(exc) if isinstance(exc, PhotoPackError) else "照片集文件读取失败"
            result["invalid"].append(dict(pack_id=directory.name, reason=reason))
    return result


def select_photo(pack, *, zone_id, route_sha, seq, photo_tag=None):
    candidates = [p for p in pack.photos if p["zone_id"] == zone_id]
    if not candidates:
        return None, "no_zone_match"
    if photo_tag:
        candidates = [p for p in candidates if photo_tag in p["tags"]]
    if not candidates:
        return None, "no_tag_match"
    seed = hashlib.sha256(f"{pack.pack_id}:{route_sha}:{seq}".encode()).digest()
    selected = candidates[int.from_bytes(seed, "big") % len(candidates)]
    # Pin the manifest, not up to 1.5 GB of image buffers. Recheck the exact bytes used.
    return _image(pack.directory, selected), dict(image_source="real_photo", photo_pack_id=pack.pack_id,
        photo_id=selected["photo_id"], photo_sha256=selected["sha256"], photo_tags=selected["tags"])
