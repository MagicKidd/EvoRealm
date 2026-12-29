"""Serial, local-only Studio walks. Only the live WebSocket owns active.lock."""

import asyncio
import importlib.util
import json
import logging
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import sys
import time
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import HTTPException, Request

from . import live_real
from .. import cases
from .._locks import try_lock_exclusive
from ..photo_pack import PhotoPackError, load_photo_pack
from ..real_ws_client import V1, transport
from ..scenario import TwinOptions

INJECTION_DELAY_S = 120  # Shared pause and slow-pace allowance in autopilot.js
TIMEOUTS = dict(PAGE=60, CONNECT=120, APPROACH=60, START=60, ROUTE=60, CLOSING=180, SAVE=60, pose=10)
RUNNER = "evorealm.studio.batch_runner"
LOG = logging.getLogger(__name__)


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as out:
        if hasattr(os, "fchmod"):
            os.fchmod(out.fileno(), 0o600)
        json.dump(data, out, ensure_ascii=False, allow_nan=False)
    tmp.replace(path)


def processes():
    if sys.platform == "win32":
        return {}
    # Wide output is essential: Chrome appends switches after the profile argument.
    try:
        rows = subprocess.check_output(
            ["ps", "-axww", "-o", "pid=,pgid=,lstart=,command="],
            env={**os.environ, "LC_ALL": "C"},
            text=True,
            errors="replace",
            timeout=3,
        )
    except (OSError, subprocess.SubprocessError):
        return {}
    table = {}
    for line in rows.splitlines():
        fields = line.split(None, 7)
        if len(fields) == 8:
            table[int(fields[0])] = (int(fields[1]), " ".join(fields[2:7]), fields[7])
    return table


def matches(record, table):
    row = table.get(record["pid"])
    if not row or row[1] != record["start_time"]:
        return False
    marker = record["marker_path"]
    if record["role"] == "runner":
        return row[0] == record["pid"] and row[2].endswith(f"-m {RUNNER} --profile={marker}")
    return record["role"] == "harness" and "agent_launcher.py " in row[2] and row[2].endswith(
        f"--studio-session={marker}")


def profile_pids(profile, table):
    flag = re.compile(r"(?:^|\s)--user-data-dir=" + re.escape(str(profile)) + r"(?=\s|$)")
    return {
        pid
        for pid, (_, _, cmd) in table.items()
        if flag.search(cmd)
        and re.search(
            r"(?:^|/)(?:Google Chrome|chrome|chromium|Chromium|Microsoft Edge|microsoft-edge|msedge)(?:\s|$)",
            cmd,
        )
    }


def signal_pid(pid, sig, group=False):
    try:
        if group and hasattr(os, "killpg"):
            os.killpg(pid, sig)
        else:
            os.kill(pid, sig)
    except (ProcessLookupError, PermissionError, OSError):
        pass


def reap(profile, records):
    # On restart a PID alone (even a former session leader) is never sufficient.
    for sig in (signal.SIGTERM, signal.SIGKILL, None):
        table = processes()
        victims = [(r["pid"], r["role"] == "runner") for r in records if matches(r, table)]
        victims.extend((pid, False) for pid in profile_pids(profile, table))
        if not victims:
            if profile.exists() and not profile.is_symlink():
                shutil.rmtree(profile)
            return
        if sig is None:
            raise RuntimeError("batch child still alive")
        for pid, group in victims:
            signal_pid(pid, sig, group)
        time.sleep(.3)


def active_walk():
    path = live_real.LOGS / "active.lock"
    if not path.exists():
        return False
    with path.open("a") as probe:
        if not try_lock_exclusive(probe):
            return True
    return False


class Batch:
    def __init__(self, directory, ownership, routes, venues, state_dir=None):
        self.root = directory.resolve()
        self.state_root = (Path(state_dir) if state_dir is not None else self.root).resolve()
        self.state_path = self.state_root / "batch_state.json"
        self.pid_path = self.state_root / "batch_pids.json"
        self.owner, self.routes, self.venues = ownership, routes, venues
        self.state = dict(batch_id=None, status="idle", items=[])
        self.timeouts = TIMEOUTS.copy()
        self.task = self.current = self.session = self.proc = self.lease = None
        self.stopping = self.shutting_down = False
        self.records = []
        self.command = [sys.executable, "-m", RUNNER]
        self.allow_software = False  # Test fixture override only. Never read from POST data.

    def save(self):
        write(self.state_path, self.state)

    def claim_files(self):
        # Another Studio sharing this slot must never reap a live batch as an orphan.
        self.state_root.mkdir(exist_ok=True, parents=True)
        lease = (self.state_root / "batch.lock").open("a")
        if not try_lock_exclusive(lease):
            lease.close()
            raise HTTPException(409, "另一 Studio 正在管理批测") from None
        return lease

    def snapshot(self):
        if self.current:
            self.current["elapsed_s"] = int(time.monotonic() - self.started)
        return {**self.state, "config": {k: v for k, v in self.state.get("config", {}).items() if k != "order"}}

    def profile(self, item):
        if not re.fullmatch("[0-9a-f]{32}", item["item_id"]):
            raise ValueError("invalid batch item")
        return self.state_root / "batch_profiles" / item["item_id"]

    async def recover(self):
        self.shutting_down = self.stopping = False
        if not self.state_path.exists():
            return
        try:
            lease = self.claim_files()
        except HTTPException:
            return
        with lease:
            await self.recover_items()

    async def recover_items(self):
        self.state = json.loads(self.state_path.read_bytes())
        records = json.loads(self.pid_path.read_bytes()) if self.pid_path.exists() else []
        for item in self.state["items"]:
            owned = any(r["role"] == "runner" and r["marker_path"] == str(self.profile(item)) for r in records)
            if item["status"] == "running" or (item["status"] == "interrupted" and owned):
                await asyncio.to_thread(reap, self.profile(item), records)
                item.update(status="interrupted", finished_at=time.time(), end_reason=item["end_reason"] or "restart")
                write(self.pid_path, [])
        for item in self.waiting():
            if "case_sha256" in item:
                try:
                    await asyncio.to_thread(self.frozen, item, queued=True)
                except HTTPException as exc:
                    item["error"] = exc.detail
        if self.state["status"] in ("running", "stopping"):
            self.state["status"] = "paused" if self.waiting() else "cancelled"
            write(self.pid_path, [])
            self.save()

    def waiting(self):
        return [i for i in self.state["items"] if i["status"] == "queued"]

    def frozen(self, item, *, queued=False):
        try:
            case = cases.read_case(self.root, item["case_sha256"])
        except cases.Problem as exc:
            raise HTTPException(409, str(exc)) from exc
        route = case["route"]
        if (any(item.get(k) != route[k] for k in ("route_id", "venue_id"))
                or queued and (item.get("planned_route_sha256") != case["planned_route_sha256"]
                               or item.get("duration_s") != route["duration_s"])):
            raise HTTPException(409, "冻结队列与案例不符")
        return case

    def validate(self, body):
        items = body.get("items") if isinstance(body, dict) else None
        if not isinstance(items, list) or not 1 <= len(items) <= 3:
            raise HTTPException(400, "每批请选择 1 至 3 条路线")
        allow = body.get("allow_live_inject", False)
        if type(allow) is not bool:
            raise HTTPException(400, "allow_live_inject 必须是布尔值")
        config = body.get("config", {})
        if not isinstance(config, dict):
            raise HTTPException(400, "批测配置无效")
        target = config.get("target", "demo")
        profiles = (V1,)
        if (target not in live_real.TWIN_TARGETS
                or config.get("profile", V1) not in profiles
                or config.get("voice", live_real.VOICES[0]) not in live_real.VOICES
                or any(type(config.get(k, False)) is not bool for k in ("approach_from_east", "commandless_start"))):
            raise HTTPException(400, "批测配置无效")
        keys = ("target", "profile", "voice", "agent_ws", "lang", "photo_pack", "approach_from_east", "commandless_start")
        common = {k: config[k] for k in keys if k in config}
        if target in live_real.TWIN_TARGETS:
            options = {k: config[k] for k in TwinOptions.model_fields if k in config}
            if config.get("approach_from_east") is False:
                options.setdefault("entry_mode", "mid_visit_wear")
            try:
                twin = TwinOptions.model_validate(options)
            except ValueError as exc:
                raise HTTPException(400, "数字孪生配置无效") from exc
            approach = twin.entry_mode == "east_arrival"
            if config.get("approach_from_east", approach) != approach or type(config.get("auto_capture", False)) is not bool:
                raise HTTPException(400, "入场方式或备图设置无效")
            common.update(twin.model_dump(), profile=V1, approach_from_east=approach)
            if "auto_capture" in config:
                common["auto_capture"] = config["auto_capture"]
        frozen = any(isinstance(i, dict) and "case_sha256" in i for i in items)
        if frozen:
            if any(not isinstance(i, dict) or set(i) != {"venue_id", "route_id", "case_sha256"} for i in items):
                raise HTTPException(400, "冻结批测不可混排普通路线")
            if set(config) - {"target", "agent_ws"}:
                raise HTTPException(400, "冻结批测不可覆盖环境与路线配置（仅允许切换 target / agent_ws）")
            env_ws = os.environ.get("EVOREALM_AGENT_WS", "").strip()
            if not config and env_ws:
                common = {"target": "custom_ws", "agent_ws": env_ws}
            else:
                common = {k: config[k] for k in ("target", "agent_ws") if k in config}
            if common.get("target") == "custom_ws":
                ws_url = (common.get("agent_ws") or env_ws).strip()
                if not ws_url:
                    raise HTTPException(400, "custom_ws 需提供 agent_ws 或设置 EVOREALM_AGENT_WS")
                try:
                    transport(ws_url)
                except ValueError as exc:
                    raise HTTPException(400, f"外部 Agent WebSocket 地址无效: {exc}") from exc
                common["agent_ws"] = ws_url
        routes, venues = self.routes(), self.venues()
        queue = []
        for item in items:
            if not isinstance(item, dict):
                raise HTTPException(400, "路线无效")
            venue, route = item.get("venue_id"), item.get("route_id")
            if frozen:
                case = self.frozen(item)
                spec = case["route"]
            else:
                if not (isinstance(venue, str) and venue in venues and isinstance(route, str) and route in routes):
                    raise HTTPException(400, "场馆或路线不存在")
                spec = json.loads(routes[route].read_bytes())
            if spec["venue_id"] != venue:
                raise HTTPException(400, "路线与场馆或目标不匹配")
            queue.append(dict(item_id=uuid4().hex, venue_id=venue, route_id=route, route_title=spec["title"],
                              duration_s=spec["duration_s"], status="queued", run_id=None, completion=None,
                              end_reason=None, started_at=None, finished_at=None, elapsed_s=0, error=None, phase=None))
            if frozen:
                queue[-1].update(case_sha256=item["case_sha256"], planned_route_sha256=case["planned_route_sha256"])
        if common.get("photo_pack") not in (None, ""):
            try:
                pack = load_photo_pack(self.root / "photo_packs", common["photo_pack"], venues)
            except PhotoPackError as exc:
                raise HTTPException(400, str(exc)) from exc
            if any(item["venue_id"] != pack.venue_id for item in queue):
                raise HTTPException(400, "照片集与批测场馆不匹配")
        return dict(batch_id=uuid4().hex, status="running", items=queue, config=common, allow_live_inject=allow)

    def _preflight_runtime(self, state):
        if self.command != [sys.executable, "-m", RUNNER]:
            return
        if importlib.util.find_spec("playwright") is None:
            raise HTTPException(
                400,
                "Playwright is not installed (未安装 Playwright): pip install -e . && python -m playwright install chromium",
            )
        cfg = state.get("config") or {}
        target = cfg.get("target")
        env_ws = os.environ.get("EVOREALM_AGENT_WS", "").strip()
        ws_url = (cfg.get("agent_ws") or (env_ws if target == "custom_ws" else "")).strip()
        if target == "custom_ws":
            if not ws_url:
                raise HTTPException(400, "External Agent WebSocket URL required (未指定 --agent-ws 地址)")
            try:
                transport(ws_url)
            except ValueError as exc:
                raise HTTPException(400, f"Invalid external Agent WebSocket URL (地址无效): {exc}") from exc
            parsed = urlsplit(ws_url)
            host = (parsed.hostname or "").lower()
            port = parsed.port or (443 if parsed.scheme == "wss" else 80)
            if host in ("127.0.0.1", "localhost"):
                try:
                    with socket.create_connection((host, port), timeout=1.5):
                        pass
                except OSError as exc:
                    raise HTTPException(
                        400,
                        f"External Agent WebSocket unreachable ({ws_url}) — start your Agent server first (外部 Agent 服务未启动或无法连接: {exc})",
                    ) from exc

    def start(self, base_url, body=None, *, resume=False):
        if self.shutting_down or self.owner.batch_id or active_walk():
            raise HTTPException(409, "已有实走或批测占用")
        if resume:
            if self.state["status"] != "paused" or not self.waiting():
                raise HTTPException(409, "没有可继续的队列")
            state = self.state
            for item in self.waiting():
                if "case_sha256" in item:
                    item["error"] = None
        else:
            if self.state["status"] == "paused":
                raise HTTPException(409, "请先继续或停止暂停的队列")
            state = self.validate(body)
        self._preflight_runtime(state)
        self.lease = self.claim_files()
        self.owner.reserve(state["batch_id"])
        self.stopping = False
        self.state = state
        self.state["status"] = "running"
        try:
            self.save()
            self.task = asyncio.create_task(self.schedule(base_url))
        except Exception:
            self.owner.release(state["batch_id"])
            self.lease.close()
            raise
        return self.snapshot()

    def cancel(self):
        if self.state["status"] not in ("running", "paused", "stopping"):
            raise HTTPException(409, "当前没有批测")
        if not self.owner.batch_id:
            with self.claim_files():
                self.cancel_waiting()
                self.save()
            return self.snapshot()
        self.stopping = True
        self.state["status"] = "stopping"
        self.save()
        return self.snapshot()

    def cancel_waiting(self):
        for item in self.waiting():
            item.update(status="cancelled", finished_at=time.time(), end_reason="cancelled")
        self.state["status"] = "cancelled"

    async def shutdown(self):
        self.stopping = self.shutting_down = True
        if self.task:
            await self.task

    def started_process(self, role, pid, marker):
        row = processes().get(pid)
        if row:
            self.records.append(dict(role=role, pid=pid, start_time=row[1], marker_path=str(marker)))
            write(self.pid_path, self.records)

    def harness_started(self, pid, marker):
        self.started_process("harness", pid, marker)

    def attach(self, session):
        if (self.stopping or not self.current or self.current["item_id"] != session.meta["batch_item_id"]
                or self.current["venue_id"] != session.venue["venue_id"]
                or session.allow_live_inject != self.state.get("allow_live_inject", False)):
            raise ValueError("expired batch item")
        self.session = session

    def detach(self, session):
        if self.session is session:
            self.session = None

    def published(self, meta, key):
        if self.current and (meta["batch_id"], meta["batch_item_id"]) == (
                self.state["batch_id"], self.current["item_id"]):
            self.current.update(run_id=key, completion=meta["completion"], end_reason=meta["end_reason"])
            self.save()

    def progress(self, phase):
        if phase not in ("PAGE", "CONNECT", "APPROACH", "READY", "START", "ROUTE", "CLOSING", "SAVE"):
            return
        item = self.current
        if item["phase"] == phase:
            return
        if phase != "READY" or item["phase"] != "APPROACH":
            self.phase_at = time.monotonic()
        item["phase"] = phase
        if phase == "ROUTE":
            self.entered = True
        self.save()

    def timeout(self):
        now = time.monotonic()
        phase = self.current["phase"]
        limit = self.timeouts["APPROACH" if phase == "READY" else phase]
        if phase == "ROUTE":
            limit += self.current["duration_s"] + (INJECTION_DELAY_S if self.state.get("allow_live_inject") else 0)
        if self.session and self.session.rows and phase != "SAVE":
            if now - self.session.last_pose_monotonic >= self.timeouts["pose"]:
                return "pose_timeout"
        if now - self.phase_at >= limit:
            return "watchdog_timeout"

    async def watch(self):
        next_save = time.monotonic() + 5
        while not self.stopping:
            reason = self.timeout()
            if reason:
                return reason
            now = time.monotonic()
            if now >= next_save:
                self.snapshot()
                self.save()
                next_save = now + 5
            try:
                line = await asyncio.wait_for(self.proc.stdout.readline(), .2)
            except TimeoutError:
                continue
            if not line:
                return None if self.current["run_id"] else "runner_exit"
            msg = json.loads(line)
            if "phase" in msg:
                self.progress(msg["phase"])
            if msg.get("error"):
                self.current["error"] = str(msg["error"])[:280]
            self.snapshot()
        return "restart" if self.shutting_down else "cancelled"

    async def cleanup(self, item, reason):
        self.owner.revoke(self.state["batch_id"], item["item_id"])
        if self.session:
            if not self.session.walk.reason and not self.session.ending:
                self.session.walk.reason = "ws_disconnect" if reason == "runner_exit" else reason
            self.session.stop_requested.set()
            until = time.monotonic() + 8
            while self.session and time.monotonic() < until:
                await asyncio.sleep(.05)
        proc = self.proc
        if proc:
            if proc.returncode is None:
                signal_pid(proc.pid, signal.SIGTERM)
                try:
                    await asyncio.wait_for(proc.wait(), 4)
                except TimeoutError:
                    pass
            # A killed runner may have left members in its private session.
            if proc.returncode is None or proc.pid not in processes():
                signal_pid(proc.pid, signal.SIGKILL, group=True)
            await proc.wait()
        await asyncio.to_thread(reap, self.profile(item), self.records)
        if self.session:
            async with asyncio.timeout(self.timeouts["SAVE"]):
                while self.session:
                    await asyncio.sleep(.05)
        write(self.pid_path, [])
        self.proc = None

    async def run_item(self, item, base_url):
        profile = self.profile(item)
        self.records = []
        self.current = item
        self.started = self.phase_at = time.monotonic()
        self.entered = False
        item.update(status="running", phase="PAGE", started_at=time.time())
        self.save()
        reason = "runner_error"
        try:
            profile.mkdir(parents=True, mode=0o700)
            config = dict(self.state["config"], route_id=item["route_id"],
                          allow_live_inject=self.state.get("allow_live_inject", False))
            if "case_sha256" in item:
                await asyncio.to_thread(self.frozen, item, queued=True)
                config["case_sha256"] = item["case_sha256"]
            ticket = self.owner.issue(self.state["batch_id"], item["item_id"], item["route_id"],
                                      item.get("case_sha256"), item.get("planned_route_sha256"))
            spec = dict(base_url=base_url, ticket=ticket, user_data_dir=str(profile), timeouts=self.timeouts,
                        config=config, allow_software=self.allow_software)
            self.proc = await asyncio.create_subprocess_exec(
                *self.command, f"--profile={profile}", start_new_session=True, cwd=live_real.ROOT,
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
            self.started_process("runner", self.proc.pid, profile)
            self.proc.stdin.write(json.dumps(spec).encode())
            self.proc.stdin.close()
            reason = await self.watch()
        except Exception as exc:
            item["error"] = str(exc.detail)[:120] if isinstance(exc, HTTPException) else type(exc).__name__
        finally:
            await self.cleanup(item, reason)
        self.snapshot()
        self.current = None
        status = "completed" if item["completion"] == "complete" else "incomplete" if item["run_id"] else "failed"
        if self.stopping and status != "completed":
            status = "interrupted" if self.shutting_down else "cancelled"
        item.update(status=status, finished_at=time.time(), end_reason=item["end_reason"] or reason)
        if status == "failed" and not item["error"]:
            item["error"] = reason
        self.save()

    async def schedule(self, base_url):
        failures = 0
        try:
            for item in self.waiting():
                if self.stopping:
                    break
                await self.run_item(item, base_url)
                failures = 0 if self.entered or item["status"] == "completed" else failures + 1
                if failures >= 2 and self.waiting():
                    self.state["status"] = "paused"
                    break
            if self.shutting_down:
                self.state["status"] = "paused" if self.waiting() else "cancelled"
            elif self.stopping:
                self.cancel_waiting()
            elif self.state["status"] != "paused":
                items = self.state.get("items") or []
                self.state["status"] = (
                    "failed" if items and all(i.get("status") == "failed" for i in items) else "completed"
                )
        except Exception as exc:
            LOG.exception("Studio batch cleanup failed")
            if self.current:
                self.current.update(status="interrupted", error=type(exc).__name__, finished_at=time.time())
                self.current = None
            self.state["status"] = "paused"
        finally:
            self.owner.release(self.state["batch_id"])
            try:
                self.save()
            finally:
                self.lease.close()


def install_batch(app, directory, routes, venues, *, state_dir=None):
    if state_dir is None and live_real.SLOT:
        state_dir = Path(directory) / "slots" / live_real.SLOT
    batch = app.state.batch = Batch(directory, app.state.walk_ownership, routes, venues, state_dir=state_dir)

    def origin(request):
        base = "http://" + request.headers["host"]
        if (request.headers.getlist("origin") != [base]
                or not re.fullmatch(r"http://(?:127\.0\.0\.1|localhost|testserver)(?::[0-9]{1,5})?", base)):
            raise HTTPException(403, "需要同源操作")
        return base

    @app.get("/api/studio/batch")
    async def status():
        return batch.snapshot()

    @app.post("/api/studio/batch")
    async def create(request: Request):
        base = origin(request)
        try:
            body = await request.json()
        except (ValueError, UnicodeError) as exc:
            raise HTTPException(400, "批测请求无效") from exc
        return batch.start(base, body)

    @app.post("/api/studio/batch/cancel")
    async def cancel(request: Request):
        origin(request)
        return batch.cancel()

    @app.post("/api/studio/batch/resume")
    async def resume(request: Request):
        return batch.start(origin(request), resume=True)
