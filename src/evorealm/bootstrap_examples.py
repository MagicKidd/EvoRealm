"""Compile and publish the bundled scenarios locally. No Studio or live Agent required."""
import argparse
import json
import os
from pathlib import Path

from . import cases
from .compile_scenario import unique

EXAMPLES = Path(__file__).with_name("examples") / "scenarios"


def bundled_scenario_paths() -> list[Path]:
    """Return all bundled scenario JSONs (full-journey + subsystem targeted benchmarks) in deterministic order."""
    top = sorted(EXAMPLES.glob("*.json"))
    nested = sorted(p for p in EXAMPLES.rglob("*.json") if p.parent != EXAMPLES)
    return [*top, *nested]


def add_runs_dir(parser):
    parser.add_argument(
        "--runs-dir",
        type=Path,
        default=os.environ.get("EVOREALM_RUNS_DIR", cases.ROOT / "sim_runs"),
        help="sim_runs directory (sim_cases is its sibling). Default: %(default)s",
    )


def publish_example(path, root):
    result = cases.compile_case(json.loads(path.read_bytes(), object_pairs_hook=unique), root)
    if result["warnings"]:
        raise ValueError(f"{path.name}: {result['warnings']}")
    cases.publish(result, root)
    key = result["case_sha256"]
    return cases.read_case(root, key)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="evorealm bootstrap", description=__doc__)
    add_runs_dir(parser)
    parser.add_argument("--verify", action="store_true", help="Also print the full verified IDs for batch requests")
    args = parser.parse_args(argv)
    paths = bundled_scenario_paths()
    if not paths:
        parser.error(f"No examples in {EXAMPLES}")
    args.runs_dir.mkdir(parents=True, exist_ok=True)
    for path in paths:
        try:
            case = publish_example(path, args.runs_dir.resolve().parent)
        except (ValueError, OSError) as exc:
            parser.error(f"{path.name}: {exc}")
        route, key = case["route"], case["case_sha256"]
        print(f"{key[:10]}  {path.stem}  {route['duration_s']}s  {route['title']}")
        if args.verify:
            print(json.dumps(dict(venue_id=route["venue_id"], route_id=route["route_id"], case_sha256=key)))
    print(f"{len(paths)} verified · evorealm actor start --case-key <name_or_short_code>")
    return 0


if __name__ == "__main__":
    main()
