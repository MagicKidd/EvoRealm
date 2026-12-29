"""One real Studio walk per process. Secrets enter via stdin, never argv or stdout."""

import asyncio
import contextlib
import json
import re
import signal
import sys
import time


def short_reason(reason, spec):
    """Only publish a sanitized first line, never a Playwright stack or launch arguments."""
    if isinstance(reason, dict):
        reason = reason.get("reason") or reason.get("end_reason")
    fallback = type(reason).__name__ if isinstance(reason, Exception) else "no_run"
    lines = str(reason or "").splitlines()
    text = lines[0].strip() if lines else ""
    if "自动测试需要硬件加速" in text:
        return "hardware_renderer_required"
    text = text.removeprefix("Page.evaluate: ").removeprefix("Error: ")
    for secret in (spec.get("ticket"), spec.get("config", {}).get("order")):
        if secret:
            text = text.replace(secret, "[已隐藏]")
    text = re.sub(r"toursim-[\w-]+-[0-9a-f]{32}", "[已隐藏]", text)
    text = re.sub(r"""(?i)(?:authorization|bearer|basic|token|ticket|order[_-]?(?:sn|id)?|订单号?)["'\s:=：]+.*""",
                  "[已隐藏]", text)
    return text[:280] or fallback


async def run(spec):
    try:
        from playwright.async_api import async_playwright
    except ImportError as exc:
        raise RuntimeError(
            "Playwright is required for headless walks: pip install -e . && python -m playwright install chromium"
        ) from exc

    stop = asyncio.Event()
    with contextlib.suppress(NotImplementedError):
        asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, stop.set)
    started = time.monotonic()

    def report(**data):
        print(json.dumps(dict(elapsed_s=round(time.monotonic() - started, 2), **data)), flush=True)

    gl_args = ["--enable-webgl", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--mute-audio"]
    if sys.platform == "darwin":
        gl_args = ["--use-gl=angle", "--use-angle=metal", *gl_args]

    async with async_playwright() as playwright:
        context = None
        last_err = None
        for ch in (None, "chrome", "msedge"):
            try:
                kwargs = dict(
                    headless=True,
                    viewport={"width": 1440, "height": 900},
                    args=gl_args,
                    handle_sigterm=False,
                )
                if ch:
                    kwargs["channel"] = ch
                context = await playwright.chromium.launch_persistent_context(spec["user_data_dir"], **kwargs)
                break
            except Exception as exc:
                last_err = exc
        if context is None:
            raise RuntimeError(f"Chromium/Chrome/Edge headless launch failed: {last_err}") from last_err
        try:
            page = context.pages[0] if context.pages else await context.new_page()
            page.on("pageerror", lambda error: report(error="pageerror"))
            page.on("console", lambda msg: report(error="console_error") if msg.type == "error" else None)
            await page.expose_function("__toursimReportProgress", lambda phase: report(phase=phase))
            timeout = spec["timeouts"]["PAGE"] * 1000
            await page.goto(spec["base_url"], wait_until="domcontentloaded", timeout=timeout)
            await page.wait_for_function("""() => document.querySelector('body:not([inert]) #liveStart:not([disabled])')
                && typeof window.__toursimStartAutopilot === 'function'""", timeout=timeout)
            if stop.is_set():
                return
            report(phase="CONNECT")
            config = dict(spec["config"], allow_software=spec.get("allow_software") is True)
            walk = asyncio.create_task(page.evaluate(
                "async ([config,ticket]) => await window.__toursimStartAutopilot(config,ticket)",
                [config, spec["ticket"]],
            ))
            stopping = asyncio.create_task(stop.wait())
            try:
                done, _ = await asyncio.wait((walk, stopping), return_when=asyncio.FIRST_COMPLETED)
                if stopping in done and not walk.done():
                    async with asyncio.timeout(2):
                        await page.evaluate("document.getElementById('liveStop').click()")
                        await walk
                result = await walk
                if not result or not result.get("run_id"):
                    report(error=short_reason(result, spec))
            finally:
                stopping.cancel()
                walk.cancel()
                await asyncio.gather(walk, stopping, return_exceptions=True)
        finally:
            with contextlib.suppress(TimeoutError):
                async with asyncio.timeout(3):
                    await context.close()


if __name__ == "__main__":
    spec = {}
    try:
        spec = json.load(sys.stdin)
        asyncio.run(run(spec))
    except Exception as exc:
        print(json.dumps({"error": short_reason(exc, spec)}), flush=True)
        sys.exit(1)
