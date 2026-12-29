"""Local-first frame staging with optional allowlisted HTTPS upload plugin.

By default, EvoRealm stages captured 3D camera JPEG frames purely in memory on loopback
(0 outbound network calls, 0 cloud credentials required). External HTTPS upload is disabled
unless EVOREALM_UPLOAD_URL and EVOREALM_UPLOAD_ALLOWED_HOSTS are explicitly configured.
"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from contextlib import asynccontextmanager, contextmanager, nullcontext
import hashlib
import os
import time
from urllib.parse import urlsplit
from uuid import uuid4

import httpx

_LOCAL_FRAMES: OrderedDict[str, bytes] = OrderedDict()
_MAX_LOCAL_FRAMES = 128


def _allowed_hosts() -> set[str]:
    raw = os.environ.get("EVOREALM_UPLOAD_ALLOWED_HOSTS", "")
    return {h.strip().lower() for h in raw.split(",") if h.strip()}


def oss_https(url: str) -> str:
    """Validate an external upload authority against the explicit allowlist before HTTPS upgrade."""
    u = urlsplit(url)
    host = (u.hostname or "").lower()
    allowed = _allowed_hosts()
    if (
        u.scheme not in ("http", "https")
        or u.fragment
        or u.username is not None
        or not host
        or (allowed and host not in allowed)
        or (not allowed and host not in ("127.0.0.1", "localhost"))
    ):
        raise ValueError("invalid resource host")
    if host in ("127.0.0.1", "localhost"):
        return url
    return u._replace(scheme="https").geturl()


def get_local_frame(url_or_key: str) -> bytes | None:
    """Retrieve a locally staged JPEG frame by its local URL or frame key."""
    key = url_or_key.rsplit("/", 1)[-1].removesuffix(".jpg")
    return _LOCAL_FRAMES.get(key)


@asynccontextmanager
async def upload_session():
    limits = httpx.Limits(max_connections=6, max_keepalive_connections=4, keepalive_expiry=180)
    async with httpx.AsyncClient(trust_env=False, timeout=8, limits=limits) as client:
        cache: dict = {}
        try:
            yield client, cache
        finally:
            cache.clear()


@contextmanager
def stage(timings: dict, name: str):
    start = time.monotonic()
    try:
        yield
    except BaseException:
        timings["failed_stage"] = name
        raise
    else:
        timings["last_completed_stage"] = name
    finally:
        key = name + "_ms"
        timings[key] = (timings.get(key) or 0) + round((time.monotonic() - start) * 1000)


async def upload(jpeg: bytes, token: str, budget, *, timeout_s: float | None = None, pool=None, timings: dict | None = None):
    t = {} if timings is None else timings
    t.update(
        sts_ms=None,
        sts_cache_hit=None,
        oss_attempts=0,
        oss_post_ms=None,
        file_url_ms=None,
        verify_ms=None,
        failed_stage=None,
        cancel_reason=None,
    )
    t.setdefault("last_completed_stage", None)
    start = time.monotonic()
    try:
        if timeout_s is not None and timeout_s <= 0:
            raise TimeoutError("frame expired")
        async with asyncio.timeout(timeout_s):
            return await _upload(jpeg, token, budget, pool, verify=timeout_s is None, t=t)
    except (TimeoutError, httpx.TimeoutException) as exc:
        t["cancel_reason"] = "timeout"
        if isinstance(exc, httpx.TimeoutException) and timeout_s is not None:
            raise TimeoutError("frame upload timeout") from exc
        raise
    except asyncio.CancelledError:
        t["cancel_reason"] = "cancelled"
        raise
    except Exception:
        t["cancel_reason"] = "upload_failed"
        raise
    finally:
        t["total_ms"] = round((time.monotonic() - start) * 1000)
        if t["cancel_reason"] and not t["failed_stage"]:
            t["failed_stage"] = "upload"


async def _upload(jpeg: bytes, token: str, budget, pool, *, verify: bool, t: dict):
    if not jpeg.startswith(b"\xff\xd8"):
        raise ValueError("JPEG required")
    budget.charge("oss_uploads")
    start = time.monotonic()
    upload_endpoint = os.environ.get("EVOREALM_UPLOAD_URL", "").strip()
    if not upload_endpoint:
        # Pure local in-memory loopback staging (default zero-key open-source path).
        with stage(t, "sts"):
            t["sts_cache_hit"] = True
        t["oss_attempts"] = 1
        key = f"{int(time.time() * 1000)}_{uuid4().hex}"
        with stage(t, "oss_post"):
            _LOCAL_FRAMES[key] = bytes(jpeg)
            while len(_LOCAL_FRAMES) > _MAX_LOCAL_FRAMES:
                _LOCAL_FRAMES.popitem(last=False)
        with stage(t, "file_url"):
            port = os.environ.get("EVOREALM_PORT", "8780").strip() or "8780"
            url = f"http://127.0.0.1:{port}/api/studio/local-frames/{key}.jpg"
        if verify:
            with stage(t, "verify"):
                stored = get_local_frame(url)
                if not stored or stored[:2] != b"\xff\xd8":
                    raise ValueError("unreadable image")
        return url, dict(
            bucket="local-loopback",
            prefix="local-frames/",
            key_hash=hashlib.sha256(key.encode()).hexdigest(),
            elapsed_ms=round((time.monotonic() - start) * 1000),
        )

    # Optional user-configured external HTTPS upload endpoint
    target = oss_https(upload_endpoint)
    headers = {"Authorization": "Bearer " + token} if token else {}
    filename = f"{int(time.time() * 1000)}_{uuid4().hex}.jpg"
    async with (nullcontext(pool) if pool is not None else upload_session()) as (client, _cache):
        with stage(t, "sts"):
            t["sts_cache_hit"] = True
        t["oss_attempts"] = 1
        with stage(t, "oss_post"):
            resp = await client.post(target, headers=headers, files={"file": (filename, jpeg, "image/jpeg")})
            resp.raise_for_status()
            payload = resp.json()
        with stage(t, "file_url"):
            url = oss_https(payload["fileUrl"])
        if verify:
            with stage(t, "verify"):
                async with client.stream("GET", url, headers={"Range": "bytes=0-1"}) as check:
                    check.raise_for_status()
                    if await anext(check.aiter_bytes(2), b"") != b"\xff\xd8":
                        raise ValueError("unreadable image")
    return url, dict(
        bucket=urlsplit(url).hostname or "custom",
        prefix="upload/",
        key_hash=hashlib.sha256(filename.encode()).hexdigest(),
        elapsed_ms=round((time.monotonic() - start) * 1000),
    )
