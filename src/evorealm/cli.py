"""Unified `evorealm` command-line interface."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

import uvicorn


def _launch_studio(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="evorealm studio",
        description="Launch EvoRealm 3D Digital-Twin Studio on loopback.",
    )
    parser.add_argument("--port", type=int, default=int(os.environ.get("EVOREALM_PORT", "8780")))
    parser.add_argument("--slot", default="", help="Optional per-port isolation slot name (e.g. compare)")
    parser.add_argument(
        "--agent-ws",
        default="",
        help="Default custom external Agent WebSocket URL (e.g. ws://127.0.0.1:8790/ws)",
    )
    env_lang = os.environ.get("EVOREALM_LANG", "").strip().lower()
    parser.add_argument(
        "--lang",
        choices=("zh", "en"),
        default=env_lang if env_lang in ("zh", "en") else None,
        help="Optional default UI/Demo Agent language (auto-detects browser locale when omitted)",
    )
    args = parser.parse_args(argv)
    os.environ["EVOREALM_PORT"] = str(args.port)
    if args.slot:
        os.environ["EVOREALM_SLOT"] = args.slot
    if args.agent_ws:
        os.environ["EVOREALM_AGENT_WS"] = args.agent_ws
    if args.lang:
        os.environ["EVOREALM_LANG"] = args.lang

    from evorealm.studio.server import app

    class StudioServer(uvicorn.Server):
        async def shutdown(self, sockets=None):
            await self.config.app.state.batch.shutdown()
            await super().shutdown(sockets=sockets)

    target_note = (
        f"External Agent WS configured: {args.agent_ws}"
        if args.agent_ws
        else "Built-in Demo Agent ready, zero API keys needed"
    )
    print(f"EvoRealm Studio listening on http://127.0.0.1:{args.port}/ ({target_note})")
    StudioServer(uvicorn.Config(app, host="127.0.0.1", port=args.port)).run()
    return 0


def _launch_demo_agent(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="evorealm demo-agent",
        description="Run the standalone zero-key bilingual Demo Agent server.",
    )
    parser.add_argument("--port", type=int, default=8789)
    parser.add_argument("--lang", choices=("zh", "en"), default="zh")
    args = parser.parse_args(argv)
    from evorealm.agents.demo_agent import create_demo_app

    print(f"EvoRealm Demo Agent listening on ws://127.0.0.1:{args.port}/api/evorealm/v1/realtime/ws (lang={args.lang})")
    uvicorn.run(create_demo_app(default_lang=args.lang), host="127.0.0.1", port=args.port)
    return 0


def _replay_log(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="evorealm replay-log",
        description="Inspect & calibrate real exported motion + BLE logs locally.",
    )
    parser.add_argument("directory", type=Path, help="Capture folder containing motion_*.log and beacon_scanner_*.log")
    args = parser.parse_args(argv)
    from evorealm.real_to_sim import RealLog

    log = RealLog(args.directory)
    print(json.dumps(log.calibration, ensure_ascii=False, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args or args[0] in ("-h", "--help"):
        print(
            "EvoRealm — Where Physical-World Agents Evolve Themselves Before Stepping Into Reality.\n\n"
            "Usage: evorealm <command> [options]\n\n"
            "Commands:\n"
            "  studio        Launch 3D Digital-Twin Web Studio (default port: 8780, zero API keys needed)\n"
            "  demo-agent    Run standalone zero-key bilingual WebSocket Demo Agent\n"
            "  bootstrap     Initialize and verify all 10 frozen benchmark scenarios (--verify)\n"
            "  compile       Compile, check, publish, or verify natural-language scenario intents\n"
            "  actor         Observe live POV frames and inject real-time virtual-human actions\n"
            "  blind-export  Export spoiler-free anonymous transcripts for blind judges\n"
            "  analyze       Run deterministic behavioral & visual-funnel diagnostics\n"
            "  scorecard     Generate the 3-column attribution & self-evolution scorecard\n"
            "  replay-log    Calibrate and inspect real exported motion/BLE sensor logs\n"
        )
        return 0

    cmd, rest = args[0], args[1:]
    if cmd == "studio":
        return _launch_studio(rest)
    if cmd == "demo-agent":
        return _launch_demo_agent(rest)
    if cmd == "bootstrap":
        from evorealm import bootstrap_examples

        return bootstrap_examples.main(rest) or 0
    if cmd == "compile":
        from evorealm import compile_scenario

        return compile_scenario.run(rest)
    if cmd == "actor":
        from evorealm import live_actor_cli

        return live_actor_cli.main(rest) or 0
    if cmd == "blind-export":
        from evorealm import export_blind_transcript

        return export_blind_transcript.main(rest) or 0
    if cmd == "analyze":
        from evorealm import evolution_analyzer

        return evolution_analyzer.main(rest) or 0
    if cmd == "scorecard":
        from evorealm import subsystem_scorecard

        return subsystem_scorecard.main(rest) or 0
    if cmd == "replay-log":
        return _replay_log(rest)

    print(f"Unknown command: {cmd!r}. Run 'evorealm --help' for available commands.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
