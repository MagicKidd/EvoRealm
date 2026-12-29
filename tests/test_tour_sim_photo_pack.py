"""Local photo-pack checks, using the existing 480×270 Studio fixture."""

import base64
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from fastapi import HTTPException

from evorealm.photo_pack import (
    MAX_BYTES, PhotoPackError, load_photo_pack, scan_photo_packs, select_photo, strip_jpeg_metadata,
)
from evorealm.real_ws_client import Budget, RealWsDevice, V1
from evorealm.studio import live_real, server


class _FakeSocket(list):
    async def send(self, raw):
        self.append(json.loads(raw))

    async def close(self):
        return None


async def device(path: Path, profile: str = V1) -> RealWsDevice:
    sink = SimpleNamespace(play=AsyncMock(), warm=Mock(), close=AsyncMock())
    d = RealWsDevice("ws://127.0.0.1:8799/ws", "order-1", "device-1", "evorealm-1.0.0", sink, Budget(10, 10, 5000, 120), path, profile=profile)
    d.ws = _FakeSocket()
    await d.receive({"type": "session.open", "messageId": "m0", "sessionId": "sid-1", "payload": {}})
    return d

VENUES = {"pit1": Path("src/evorealm/venues/pit1/venue.json")}
FIXTURE = (server.FIXTURES / "runs/sample_pit1_bundle/frames/t0012_01.jpg").read_bytes()


def segment(marker, payload):
    return bytes([255, marker]) + (len(payload) + 2).to_bytes(2, "big") + payload


META = b"".join(segment(i, b"Exif\x00\x00GPS-XMP-IPTC") for i in range(225, 240))
# The fixture has an ICC profile in APP2 after its JFIF header.
assert FIXTURE[20:22] == b"\xff\xe2"
ORIGINAL = FIXTURE[:20] + FIXTURE[22 + int.from_bytes(FIXTURE[22:24], "big"):]
RAW = FIXTURE[:2] + META + FIXTURE[2:]


def make_pack(root, image=RAW, consent="faces_blurred", **extra):
    directory = root / "pit"
    directory.mkdir(parents=True, exist_ok=True)
    entry = dict(photo_id="p001", file="one.JPEG", sha256=hashlib.sha256(image).hexdigest(),
                 zone_id="east", tags=["backlit"], anchors=[], note="")
    entry.update(extra)
    (directory / "one.JPEG").write_bytes(image)
    doc = dict(pack_id="pit", schema_version="tour_sim.photo_pack.v1", venue_id="pit1", photos=[entry])
    if consent is not None:
        doc["consent"] = consent
    (directory / "pack.json").write_text(json.dumps(doc))
    return directory


def test_strip_metadata():
    clean = strip_jpeg_metadata(RAW)
    assert clean == ORIGINAL and b"GPS-XMP" not in clean and b"\xff\xe1" not in clean
    assert server.jpeg_bytes(base64.b64encode(clean).decode()) == ORIGINAL
    # Preserve stuffed FF and restart codes. A later scan can have metadata too.
    start = ORIGINAL.index(b"\xff\xda")
    second = ORIGINAL[start:]
    split = ORIGINAL[:-2] + b"\xff\x00\xe1\xff\xd2"
    assert strip_jpeg_metadata(split + META + second) == split + second
    for broken in (RAW[:-1], RAW[:-1]+b"\xff", RAW[:2]+b"\xff\xe1\x00\x01"+RAW[2:], RAW+b"extra"):
        with pytest.raises(PhotoPackError):
            strip_jpeg_metadata(broken)


@pytest.mark.parametrize("change", [
    {"consent": c} for c in (None, "", "authorized", "unknown")
] + [
    {"zone_id": "other"}, {"tags": ["dark"]}, {"tags": "clear"}, {"sha256": "0"*64},
    {"file": "../one.jpg"}, {"file": "sub\\one.jpg"}, {"file": "one.png"},
    {"image": RAW.replace(b"\x01\x0e\x01\xe0", b"\x01\x0e\x01\xe1", 1)},
    {"image": bytes(MAX_BYTES+1)}, {"image": b"not jpeg"},
])
def test_invalid(tmp_path, change):
    make_pack(tmp_path, **change)
    data = scan_photo_packs(tmp_path, VENUES)
    assert not data["packs"] and data["invalid"][0]["reason"]


def test_links_and_pin(tmp_path):
    directory = make_pack(tmp_path, consent="no_people")
    pack = load_photo_pack(tmp_path, "pit", VENUES, "pit1")
    (tmp_path / "other").symlink_to(directory)
    for name in ("other", "../pit", "/tmp", "."):
        with pytest.raises(PhotoPackError):
            load_photo_pack(tmp_path, name, VENUES)
    photo = directory / "one.JPEG"
    photo.write_bytes(ORIGINAL)
    with pytest.raises(PhotoPackError, match="SHA"):
        select_photo(pack, zone_id="east", route_sha="route", seq=0)
    photo.rename(directory / "hidden.jpg")
    photo.symlink_to(directory / "hidden.jpg")
    with pytest.raises(PhotoPackError, match="符号链接"):
        load_photo_pack(tmp_path, "pit", VENUES)


def test_selection(tmp_path):
    directory = make_pack(tmp_path)
    manifest = directory / "pack.json"
    doc = json.loads(manifest.read_bytes())
    doc["photos"].append(dict(doc["photos"][0], photo_id="p002"))
    manifest.write_text(json.dumps(doc))
    pack = load_photo_pack(tmp_path, "pit", VENUES)
    for seq in range(5):
        args = dict(zone_id="east", route_sha="route", seq=seq, photo_tag="backlit")
        jpeg, meta = select_photo(pack, **args)
        assert (jpeg, meta) == select_photo(pack, **args)
        expected = int.from_bytes(hashlib.sha256(f"pit:route:{seq}".encode()).digest(), "big") % 2
        assert jpeg == ORIGINAL and meta["photo_id"] == doc["photos"][expected]["photo_id"]
    assert select_photo(pack, zone_id="west", route_sha="", seq=0) == (None, "no_zone_match")
    assert select_photo(pack, zone_id="east", route_sha="", seq=0, photo_tag="clear") == (None, "no_tag_match")
    for entries in ([], doc["photos"]*251):
        manifest.write_text(json.dumps(dict(doc, photos=entries)))
        with pytest.raises(PhotoPackError, match="500"):
            load_photo_pack(tmp_path, "pit", VENUES)


@pytest.mark.anyio
async def test_catalog_and_batch(tmp_path):
    app = server.create_app(artifacts=tmp_path)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
        url = "/api/studio/photo-packs"
        response = await client.get(url)
        assert response.status_code == 200 and response.json() == {"packs": [], "invalid": []}
        make_pack(tmp_path / "photo_packs")
        data = (await client.get(url + "?venue_id=pit1")).json()
        assert data["packs"][0]["zones"] == ["east"] and data["packs"][0]["count"] == 1
        assert not (await client.get(url + "?venue_id=asian_art_sf")).json()["packs"]
    body = dict(items=[dict(venue_id="pit1", route_id="pit1_fast_15min")], config=dict(photo_pack="pit"))
    batch = app.state.batch
    assert batch.validate(body)["config"]["photo_pack"] == "pit"
    for value in ("missing", "../pit", 123):
        with pytest.raises(HTTPException):
            batch.validate(dict(body, config={"photo_pack": value}))
    with pytest.raises(PhotoPackError):
        load_photo_pack(tmp_path / "photo_packs", "pit", VENUES, "asian_art_sf")


@pytest.mark.anyio
async def test_submit_clock_and_manifest(tmp_path, monkeypatch):
    root = tmp_path / "packs"
    make_pack(root)
    start = dict(target="demo", profile=V1, venue_id="pit1", route_id="test",
                 pose=dict(x_m=248, y_m=36, yaw_deg=180, pitch_deg=0), config={"photo_pack": "pit"})
    s = live_real.Session(None, start, lambda: VENUES, lambda data: b"render", photo_root=root)
    s.emit, s.path = AsyncMock(), tmp_path / "session"
    for name in ("frames", "audio"):
        (s.path / name).mkdir(parents=True)
    d = s.device = await device(s.path, V1)
    d.budget = s.budget
    s.sink = SimpleNamespace(login="unused", warm=Mock())
    now = 5000
    monkeypatch.setattr(s.budget, "ms", lambda: now)

    async def upload(jpeg, login, budget):
        nonlocal now
        now += 2500
        return "https://example.invalid/photo", dict(elapsed_ms=2500)

    spy = AsyncMock(side_effect=upload)
    monkeypatch.setattr(live_real, "upload", spy)
    await s.submit(dict(jpeg="data", text="这是什么", withPhoto=True, photo_tag="backlit", render_age_ms=0))
    payload = d.ws[-1]["payload"]
    assert payload["captureElapsedMs"] == 5000 and payload["sampleElapsedMs"] == 7500
    assert spy.await_args.args[0] == ORIGINAL
    assert s.photos[0]["frame_path"] == ""
    await s.receive_photo(dict(jpeg="data", capture_id="test", trigger="script", photo_tag="clear", render_age_ms=0))
    await s.photo_job
    assert s.photos[-1]["photo_fallback"] == "no_tag_match"
    s.pos["x_m"] = 11
    await s.submit(dict(jpeg="data", trigger="auto_stop", render_age_ms=0))
    assert s.photos[-1]["photo_fallback"] == "no_zone_match" and spy.await_args.args[0] == b"render"
    s.pos["x_m"] = 248
    await s.submit(dict(jpeg="data", trigger="auto_turn", render_age_ms=0))
    assert spy.await_args.args[0] == ORIGINAL
    await s.submit(dict(jpeg="data", localPhoto=True))
    assert "captureElapsedMs" not in d.ws[-1]["payload"] and spy.await_args.args[0] == b"render"
    s.rows.append(dict(t_s=0, pos=s.pos, connected=True))
    runs = tmp_path / "runs"
    folder = runs / s.publish(runs)
    meta = json.loads((folder / "manifest.json").read_bytes())
    frame = json.loads((folder / "frames/index.json").read_bytes())[0]
    assert frame["image_source"] == "real_photo" and frame["photo_pack_id"] == "pit"
    assert frame["photo_id"] == "p001" and frame["photo_tags"] == ["backlit"]
    assert frame["photo_sha256"] == hashlib.sha256(RAW).hexdigest()
    assert meta["config"]["photo_pack"] == "pit" and meta["photo_pack"] == s.photo_pack.identity()
    assert meta["image_sources"] == {"render_3d": 2, "real_photo": 2, "local_photo": 1}
    assert meta["vlm_domain"] == "mixed_3d_and_real_photo_pack"


@pytest.mark.parametrize("little", [True, False])
def test_orientation_before_strip(tmp_path, little):
    import struct

    order = "<" if little else ">"
    header = (b"II" if little else b"MM") + struct.pack(order+"HIH", 42, 8, 2)
    for direction in (1, 6):
        tiff = header + bytes(12) + struct.pack(order+"HHIH", 0x112, 3, 1, direction) + bytes(6)
        image = ORIGINAL[:2] + segment(225, b"Exif\0\0"+tiff) + ORIGINAL[2:]
        make_pack(tmp_path, image)
        if direction == 1:
            assert strip_jpeg_metadata(image) == ORIGINAL
        else:
            with pytest.raises(PhotoPackError, match="先转正"):
                load_photo_pack(tmp_path, "pit", VENUES)


@pytest.mark.parametrize("offset", [0, 7, 9, 0xffffffff])
def test_exif_ifd0_out_of_bounds(offset):
    tiff = b"II\x2a\x00" + offset.to_bytes(4, "little") + b"\0\0"
    image = ORIGINAL[:2] + segment(225, b"Exif\0\0"+tiff) + ORIGINAL[2:]
    with pytest.raises(PhotoPackError, match="EXIF 目录不完整"):
        strip_jpeg_metadata(image)


def test_catalog_cache_invalidation(tmp_path, monkeypatch):
    from evorealm import photo_pack

    directory = make_pack(tmp_path)
    reader = Mock(wraps=photo_pack._image)
    monkeypatch.setattr(photo_pack, "_image", reader)
    first = scan_photo_packs(tmp_path, VENUES)
    assert first["packs"] and scan_photo_packs(tmp_path, VENUES) == first
    assert reader.call_count == 1
    manifest = directory / "pack.json"
    manifest.write_bytes(manifest.read_bytes()+b" ")
    assert scan_photo_packs(tmp_path, VENUES) != first and reader.call_count == 2
    (directory / "one.JPEG").write_bytes(RAW[:-1] + b"x")
    assert "SHA" in scan_photo_packs(tmp_path, VENUES)["invalid"][0]["reason"]
    assert not scan_photo_packs(tmp_path, VENUES, "asian_art_sf")["invalid"]
