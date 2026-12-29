#!/usr/bin/env python3
"""Automated Bilingual 3-Act Demo Recorder for EvoRealm (Playwright + WebGL2 + FFmpeg).

Launches an isolated loopback EvoRealm Studio on port 8782 (never touching 8765-8775),
drives the real zero-key bilingual Demo Agent across a 3-act wearable walkthrough in both
English (`en`) and Chinese (`zh`), and produces:
  - docs/assets/demo_en.gif & website/assets/demo_en.gif  (<= 2.5 MB optimized palette GIF)
  - docs/assets/demo_zh.gif & website/assets/demo_zh.gif  (<= 2.5 MB optimized palette GIF)
  - docs/assets/demo_en.mp4 & docs/assets/demo_zh.mp4     (1280x720 HD H.264 MP4 for Releases)
  - docs/assets/studio_ar_en.jpg, studio_arcui_en.jpg, studio_walk_zh.jpg (+ website/assets/)
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

import httpx
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def wait_http(url: str, timeout_s: float = 20.0) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            r = httpx.get(url, timeout=1.5, trust_env=False)
            if r.status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.2)
    raise RuntimeError(f"Timed out waiting for {url}")


def encode_media(frames_dir: Path, fps: int, mp4_out: Path, gif_out: Path) -> None:
    ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
    mp4_out.parent.mkdir(parents=True, exist_ok=True)
    gif_out.parent.mkdir(parents=True, exist_ok=True)

    # 1. HD 1280x720 H.264 MP4
    subprocess.run(
        [
            ffmpeg,
            "-y",
            "-v",
            "error",
            "-framerate",
            str(fps),
            "-i",
            str(frames_dir / "frame_%04d.jpg"),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-preset",
            "fast",
            "-crf",
            "21",
            str(mp4_out),
        ],
        check=True,
    )

    # 2. Optimized 2-pass palette GIF (target <= 2.4 MB)
    for width, out_fps, colors in ((800, 10, 128), (720, 9, 96), (640, 8, 80)):
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as pal_tmp:
            palette = Path(pal_tmp.name)
        try:
            vf_pal = f"fps={out_fps},scale={width}:-1:flags=lanczos,palettegen=max_colors={colors}:stats_mode=diff"
            subprocess.run(
                [ffmpeg, "-y", "-v", "error", "-i", str(mp4_out), "-vf", vf_pal, str(palette)],
                check=True,
            )
            lavfi = f"fps={out_fps},scale={width}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle"
            subprocess.run(
                [ffmpeg, "-y", "-v", "error", "-i", str(mp4_out), "-i", str(palette), "-lavfi", lavfi, str(gif_out)],
                check=True,
            )
        finally:
            palette.unlink(missing_ok=True)
        if gif_out.stat().st_size <= 2_650_000:
            break


def record_language(lang: str, port: int, fps: int = 10) -> dict:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(ROOT / "src") + (os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else "")
    env["EVOREALM_PORT"] = str(port)
    env["EVOREALM_SLOT"] = f"rec_{lang}"
    env["EVOREALM_LANG"] = lang
    env["EVOREALM_SPEECH_SCALE"] = "0.55"

    server = subprocess.Popen(
        [sys.executable, "-m", "evorealm.cli", "studio", "--port", str(port), "--slot", f"rec_{lang}", "--lang", lang],
        cwd=ROOT,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    tmp_dir = Path(tempfile.mkdtemp(prefix=f"evorealm_rec_{lang}_"))
    still_primary = ROOT / "docs" / "assets" / f"studio_ar_{lang}.jpg"
    still_arc = ROOT / "docs" / "assets" / f"studio_arcui_{lang}.jpg"

    try:
        base_url = f"http://127.0.0.1:{port}"
        wait_http(f"{base_url}/api/venues")

        with sync_playwright() as p:
            gl_args = [
                "--enable-webgl",
                "--ignore-gpu-blocklist",
                "--autoplay-policy=no-user-gesture-required",
                "--mute-audio",
            ]
            if sys.platform == "darwin":
                gl_args = ["--use-gl=angle", "--use-angle=metal", *gl_args]
            browser = None
            for ch in ("chrome", "msedge", None):
                try:
                    browser = p.chromium.launch(channel=ch, headless=True, args=gl_args) if ch else p.chromium.launch(headless=True, args=gl_args)
                    break
                except Exception:
                    continue
            if browser is None:
                raise RuntimeError("Could not launch Chrome, Edge, or Playwright Chromium")
            context = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
            page = context.new_page()
            page.goto(f"{base_url}/?lang={lang}", wait_until="networkidle")
            page.wait_for_function("() => !document.getElementById('liveStart').disabled", timeout=20000)
            time.sleep(0.6)

            frame_idx = 0

            def snap(count: int = 1, delay_s: float = 1.0 / fps) -> None:
                nonlocal frame_idx
                for _ in range(count):
                    page.screenshot(path=str(tmp_dir / f"frame_{frame_idx:04d}.jpg"), type="jpeg", quality=90)
                    frame_idx += 1
                    if delay_s > 0:
                        time.sleep(delay_s)

            # Act 1: 45° AR Glasses Frame + Start Live Zero-Key Session + Walk East Overlook
            page.select_option("#perspective", "ar")
            snap(6)
            page.click("#liveStart")
            page.wait_for_function("() => document.body.hasAttribute('data-live')", timeout=15000)
            snap(10)

            # Smooth lateral walk along the front overlook railing + head pan across 38 columns of 3D warriors
            canvas = page.locator("#world")
            box = canvas.bounding_box()
            cx = (box["x"] + box["width"] * 0.5) if box else 420
            cy = (box["y"] + box["height"] * 0.5) if box else 260
            page.mouse.click(cx, cy)
            page.keyboard.down("KeyD")
            for step in range(18):
                if step in (4, 5):
                    page.keyboard.press("KeyQ")
                elif step in (11, 12, 13):
                    page.keyboard.press("KeyE")
                snap(1)
            page.keyboard.up("KeyD")
            snap(8)
            shutil.copy2(tmp_dir / f"frame_{frame_idx - 1:04d}.jpg", still_primary)

            # Act 2: Switch to ArcUI 5-Direction Spatial Glasses HUD (Center Stage) + Ask Multimodal POV Question
            page.select_option("#perspective", "arc")
            page.click('#directions button[data-look="MAIN"]')
            snap(10)
            shutil.copy2(tmp_dir / f"frame_{frame_idx - 1:04d}.jpg", still_arc)

            question = (
                "Why do all the vanguard ranks face east?"
                if lang == "en"
                else "前排这些兵马俑为什么全都面朝东方？"
            )
            if not page.is_checked("#askPhoto"):
                page.check("#askPhoto")
            page.fill("#utterance", question)
            snap(6)
            page.click('#ask button[type="submit"]')
            snap(20)

            # Act 3: Return to AR HUD + Trigger Instant Concise Control Fulfillment + Glide Along Overlook
            page.select_option("#perspective", "ar")
            snap(5)
            page.click('#quick button[data-code="Digit1"]')
            snap(10)
            page.mouse.click(cx, cy)
            page.keyboard.down("KeyD")
            snap(10)
            page.keyboard.up("KeyD")
            snap(8)

            page.click("#liveStop")
            time.sleep(0.5)
            browser.close()

        mp4_path = ROOT / "docs" / "assets" / f"demo_{lang}.mp4"
        gif_path = ROOT / "docs" / "assets" / f"demo_{lang}.gif"
        encode_media(tmp_dir, fps=fps, mp4_out=mp4_path, gif_out=gif_path)

        # Mirror GIFs, HD MP4s, and stills into website/assets/
        web_assets = ROOT / "website" / "assets"
        web_assets.mkdir(parents=True, exist_ok=True)
        shutil.copy2(gif_path, web_assets / gif_path.name)
        shutil.copy2(mp4_path, web_assets / mp4_path.name)
        shutil.copy2(still_primary, web_assets / still_primary.name)
        shutil.copy2(still_arc, web_assets / still_arc.name)

        return {
            "lang": lang,
            "frames": frame_idx,
            "gif": str(gif_path),
            "gif_mb": round(gif_path.stat().st_size / (1024 * 1024), 2),
            "mp4": str(mp4_path),
            "mp4_mb": round(mp4_path.stat().st_size / (1024 * 1024), 2),
        }
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
        shutil.rmtree(tmp_dir, ignore_errors=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8782, help="Isolated loopback port (8780-8785)")
    parser.add_argument("--langs", nargs="+", choices=("en", "zh"), default=["en", "zh"])
    args = parser.parse_args()
    results = [record_language(lang, args.port) for lang in args.langs]
    for r in results:
        print(f"[{r['lang'].upper()}] {r['frames']} frames -> GIF {r['gif_mb']} MB ({r['gif']}) | MP4 {r['mp4_mb']} MB ({r['mp4']})")


if __name__ == "__main__":
    main()
